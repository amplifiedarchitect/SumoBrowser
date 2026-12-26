// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"sumo/link/internal/cdpwire"
)

// The phone's browser, for the PC's agent. While the app asks for it (POST
// /link/<secret>/browser, renewed with each chat), the helper waits on the PC's
// /link/cdp/next; for each stream the PC names it dials the browser's own
// DevTools socket and the PC's /link/cdp/stream/<id>, and pipes one to the
// other. Chromium admits only this app's uid on that socket (devtools_auth.cc);
// the helper runs as the app, so no other app reaches the browser through it.

// bridgeFor is how long one request from the app keeps the bridge up.
const bridgeFor = 30 * time.Minute

// devtoolsSockets: the browser's DevTools socket (abstract), by Sumo's own name
// first; Chromium adds the pid when the name is taken.
func devtoolsSockets() []string {
	ppid := os.Getppid() // the app: the helper is its child
	return []string{
		"@sumo_devtools_remote",
		fmt.Sprintf("@sumo_devtools_remote_%d", ppid),
		"@chrome_devtools_remote",
		fmt.Sprintf("@chrome_devtools_remote_%d", ppid),
	}
}

func dialDevtools(ctx context.Context) (net.Conn, error) {
	var d net.Dialer
	var last error
	for _, name := range devtoolsSockets() {
		c, err := d.DialContext(ctx, "unix", name)
		if err == nil {
			return c, nil
		}
		last = err
	}
	return nil, fmt.Errorf("the browser's DevTools socket: %w", last)
}

type browserBridge struct {
	mu      sync.Mutex
	until   time.Time
	running bool
	// dial reaches the browser's DevTools socket; tests replace it.
	dial func(ctx context.Context) (net.Conn, error)
}

// handleBrowser is POST /link/<secret>/browser: keep the bridge up for the next
// bridgeFor. The app calls it as the assistant opens and with each chat.
func (h *Helper) handleBrowser(w http.ResponseWriter, _ *http.Request) {
	if h.cfg.NoBrowser {
		fail(w, http.StatusForbidden, "this device does not lend its browser")
		return
	}
	if h.state() == nil {
		fail(w, http.StatusServiceUnavailable, "not paired")
		return
	}
	b := &h.browser
	b.mu.Lock()
	b.until = time.Now().Add(bridgeFor)
	start := !b.running
	b.running = true
	b.mu.Unlock()
	if start {
		h.wg.Go(h.bridgeLoop)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// bridgeLoop waits on the PC for streams until the bridge's time is over.
func (h *Helper) bridgeLoop() {
	b := &h.browser
	defer func() {
		b.mu.Lock()
		b.running = false
		b.mu.Unlock()
	}()
	for {
		b.mu.Lock()
		over := time.Now().After(b.until)
		b.mu.Unlock()
		if over || h.ctx.Err() != nil {
			return
		}
		st, ready := h.peer()
		if st == nil || !ready {
			h.pause(2 * time.Second)
			continue
		}
		id, err := h.nextStream(st)
		if err != nil {
			log.Printf("browser bridge: %v", err)
			h.pause(2 * time.Second)
			continue
		}
		if id != "" {
			go h.joinStream(st, id)
		}
	}
}

func (h *Helper) pause(d time.Duration) {
	select {
	case <-h.ctx.Done():
	case <-time.After(d):
	}
}

// nextStream is one long poll on the PC: a stream id, or "" when none came.
func (h *Helper) nextStream(st *State) (string, error) {
	ctx, cancel := context.WithTimeout(h.ctx, 60*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+st.Onion+".onion/link/cdp/next", nil)
	req.Header.Set("Authorization", "Bearer "+st.Token)
	resp, err := h.rt.RoundTrip(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusNoContent:
		return "", nil
	case http.StatusOK:
		var next struct {
			Stream string `json:"stream"`
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&next); err != nil {
			return "", err
		}
		return next.Stream, nil
	default:
		return "", fmt.Errorf("the PC returned error %d", resp.StatusCode)
	}
}

// joinStream dials the browser and the PC's end of stream id, and pipes them.
func (h *Helper) joinStream(st *State, id string) {
	ctx, cancel := context.WithTimeout(h.ctx, 30*time.Second)
	dial := h.browser.dial
	switch {
	case dial != nil:
	case h.cfg.Browser != nil:
		dial = h.cfg.Browser.dial
	default:
		dial = dialDevtools
	}
	local, err := dial(ctx)
	if err != nil {
		cancel()
		log.Printf("browser bridge: %v", err)
		return
	}
	cancel()
	// The stream's own context lives as long as the stream: a request's context
	// also governs an upgraded connection, so only the handshake has a deadline.
	streamCtx, endStream := context.WithCancel(h.ctx)
	defer endStream()
	handshake := time.AfterFunc(30*time.Second, endStream)
	req, _ := http.NewRequestWithContext(streamCtx, http.MethodGet, "http://"+st.Onion+".onion/link/cdp/stream/"+id, nil)
	req.Header.Set("Authorization", "Bearer "+st.Token)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "sumo-cdp")
	req.Header.Set(cdpwire.EncodingHeader, cdpwire.Deflate)
	resp, err := h.rt.RoundTrip(req)
	if !handshake.Stop() && err == nil {
		resp.Body.Close()
		local.Close()
		return
	}
	if err != nil {
		local.Close()
		log.Printf("browser bridge: stream: %v", err)
		return
	}
	remote, ok := resp.Body.(io.ReadWriteCloser)
	if resp.StatusCode != http.StatusSwitchingProtocols || !ok {
		resp.Body.Close()
		local.Close()
		log.Printf("browser bridge: stream: the PC returned error %d", resp.StatusCode)
		return
	}
	// A PC that knows it packs the stream (cdpwire); an older one leaves it as it is.
	pc := io.ReadWriter(remote)
	if strings.EqualFold(resp.Header.Get(cdpwire.EncodingHeader), cdpwire.Deflate) {
		pc = cdpwire.Deflated(remote)
	}
	done := make(chan struct{})
	go func() {
		serveCDP(pc, local)
		close(done)
	}()
	select {
	case <-done:
	case <-h.ctx.Done():
	}
	local.Close()
	remote.Close()
}
