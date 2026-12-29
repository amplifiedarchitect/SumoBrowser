// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"strings"
	"sync"
	"time"

	"sumo/link/internal/keys"
	"sumo/link/internal/tor"
)

// sharedTor is the tor that carries the links of this device: one for each device, whatever the number of PCs.
type sharedTor struct {
	opts tor.Options
	ctx  context.Context // tor ends with it
	wg   sync.WaitGroup  // the tor loop

	torMu    sync.Mutex
	torOn    bool
	tor      *tor.Process
	socks    string
	progress int
	torErr   string
	want     map[*Helper]clientKey // the key tor should hold for each link: the QR's during a pairing, then the phone's own

	keyMu sync.Mutex        // one change of tor's client keys at a time
	held  map[string]string // the keys the running tor holds, by onion (keyMu)

	lookMu sync.Mutex // one fresh lookup at a time
	looked time.Time  // the last one (lookMu)
}

type clientKey struct{ onion, private string }

// newTor makes the tor of cfg's program, with its files in dir. It starts with the first pairing.
func newTor(ctx context.Context, cfg Config, dir string) *sharedTor {
	return &sharedTor{ctx: ctx, want: map[*Helper]clientKey{}, held: map[string]string{},
		opts: tor.Options{Exe: cfg.TorExe, Launcher: cfg.Launcher, Run: cfg.RunTor, DataDir: dir,
			// Only .onion through this SOCKS port: another app on the phone can't borrow it as a proxy.
			Extra: []string{"SocksPort auto OnionTrafficOnly"}}}
}

// startTor starts the tor loop once: at launch when paired, else at the first pair.
func (t *sharedTor) startTor() {
	t.torMu.Lock()
	defer t.torMu.Unlock()
	if t.torOn || t.ctx.Err() != nil {
		return
	}
	t.torOn = true
	t.wg.Go(t.torLoop)
}

// torLoop keeps tor running until its context ends: if it exits, it starts again.
func (t *sharedTor) torLoop() {
	for {
		p, err := tor.Start(t.ctx, t.opts)
		if err == nil {
			t.runTor(p)
		} else if t.ctx.Err() == nil {
			log.Printf("tor: %v", err)
			t.torMu.Lock()
			t.torErr = "tor: " + err.Error()
			t.torMu.Unlock()
		}
		select {
		case <-t.ctx.Done():
			return
		case <-time.After(5 * time.Second):
		}
	}
}

// runTor watches one tor until it exits or its context ends. The client keys go in again at each start
// (they are kept in tor's memory only).
func (t *sharedTor) runTor(p *tor.Process) {
	v, err := p.Ctrl.GetInfo("net/listeners/socks")
	f := strings.Fields(v)
	if err != nil || len(f) == 0 {
		log.Printf("tor: no SOCKS port: %v", err)
		p.Stop()
		return
	}
	t.keyMu.Lock()
	t.torMu.Lock()
	t.tor, t.socks, t.progress, t.torErr = p, strings.Trim(f[0], `"`), 0, ""
	t.torMu.Unlock()
	clear(t.held)
	t.keyMu.Unlock()
	t.applyKeys()
	log.Printf("tor started")
	tick := time.NewTicker(500 * time.Millisecond)
	defer tick.Stop()
	defer func() {
		t.torMu.Lock()
		t.tor, t.socks, t.progress = nil, "", 0
		t.torMu.Unlock()
	}()
	for {
		select {
		case <-t.ctx.Done():
			p.Stop()
			log.Printf("tor stopped")
			return
		case <-p.Exited():
			log.Printf("tor exited; starting it again")
			return
		case <-tick.C:
			t.torMu.Lock()
			done := t.progress >= 100
			t.torMu.Unlock()
			if done {
				continue
			}
			if n, err := p.Ctrl.Bootstrap(); err == nil {
				t.torMu.Lock()
				t.progress = n
				t.torMu.Unlock()
			}
		}
	}
}

// setKey makes tor hold this client key for this onion as h's (and no other of h's); "" holds none.
func (t *sharedTor) setKey(h *Helper, onion, private string) {
	t.torMu.Lock()
	if onion == "" {
		delete(t.want, h)
	} else {
		t.want[h] = clientKey{onion, private}
	}
	t.torMu.Unlock()
	t.applyKeys()
}

// applyKeys gives the running tor the wanted keys. Whoever runs it last applies the latest ones.
func (t *sharedTor) applyKeys() {
	t.keyMu.Lock()
	defer t.keyMu.Unlock()
	t.torMu.Lock()
	p, want := t.tor, map[string]string{}
	for _, k := range t.want {
		want[k.onion] = k.private
	}
	t.torMu.Unlock()
	if p == nil {
		return
	}
	for onion, private := range t.held {
		if want[onion] != private {
			_ = p.Ctrl.ClientAuthRemove(onion)
			delete(t.held, onion)
		}
	}
	for onion, private := range want {
		if t.held[onion] == private {
			continue
		}
		b64, err := keys.PrivateBase64(private)
		if err == nil {
			_ = p.Ctrl.ClientAuthRemove(onion) // none yet is fine
			err = p.Ctrl.ClientAuthAdd(onion, b64)
		}
		if err != nil {
			log.Printf("tor: client key: %v", err)
			continue
		}
		t.held[onion] = private
	}
}

// linkedElsewhere: another link of this device is with the PC at this onion.
func (t *sharedTor) linkedElsewhere(h *Helper, onion string) bool {
	t.torMu.Lock()
	defer t.torMu.Unlock()
	for other, k := range t.want {
		if other != h && k.onion == onion {
			return true
		}
	}
	return false
}

// torState is tor's SOCKS port ("" while it does not run), how far it has connected (0-100), and its last error.
func (t *sharedTor) torState() (socks string, progress int, problem string) {
	t.torMu.Lock()
	defer t.torMu.Unlock()
	return t.socks, t.progress, t.torErr
}

func (t *sharedTor) process() *tor.Process {
	t.torMu.Lock()
	defer t.torMu.Unlock()
	return t.tor
}

// waitTor waits until tor has bootstrapped.
func (t *sharedTor) waitTor(ctx context.Context) error {
	for {
		socks, n, _ := t.torState()
		if socks != "" && n >= 100 {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("%w: Tor is still connecting (%d%%)", errNoAnswer, n)
		case <-time.After(500 * time.Millisecond):
		}
	}
}

// dialTries: how long each try for a connection to the PC may take.
var dialTries = []time.Duration{15 * time.Second, 20 * time.Second, 30 * time.Second, 55 * time.Second}

// dialTor connects through tor's SOCKS port (tor resolves the .onion itself). A PC that just started again has
// new introduction points. Tor may still hold the old ones: a relay accepts the request, nobody answers, and every
// later stream joins that dead circuit. So a try that hangs ends, and the next one starts from a fresh lookup.
func (h *Helper) dialTor(ctx context.Context, addr string) (net.Conn, error) {
	var last error
	for _, limit := range dialTries {
		socks, _, _ := h.torState()
		p := h.process()
		if socks == "" {
			return nil, errors.New("Tor is not running")
		}
		began := time.Now()
		try, cancel := context.WithTimeout(ctx, limit)
		c, err := tor.DialSOCKS(try, socks, addr)
		cancel()
		if err == nil {
			return c, nil
		}
		last = err
		if ctx.Err() != nil || time.Since(began) < limit {
			break // the caller gave up, or tor said no
		}
		h.lookAgain(p, began, h.othersAnswer())
	}
	return nil, last
}

// lookPause: the least time between two fresh lookups while another PC answers. A lookup costs that one its circuits too.
const lookPause = 2 * time.Minute

// othersAnswer: another PC of this device answered when it was last asked.
func (h *Helper) othersAnswer() bool {
	h.torMu.Lock()
	var others []*Helper
	for other := range h.want {
		if other != h {
			others = append(others, other)
		}
	}
	h.torMu.Unlock()
	for _, other := range others {
		if other.Status().Reachable {
			return true
		}
	}
	return false
}

// lookAgain makes tor forget the PCs' introduction points and unanswered circuits, unless another try did since began.
// Tor forgets the client keys with them, so the keys go in again.
func (t *sharedTor) lookAgain(p *tor.Process, began time.Time, sparing bool) {
	t.lookMu.Lock()
	defer t.lookMu.Unlock()
	if p == nil || t.looked.After(began) || (sparing && time.Since(t.looked) < lookPause) {
		return
	}
	t.looked = time.Now()
	log.Printf("no answer for %.0f s; looking the PC up again", time.Since(began).Seconds())
	if _, err := p.Ctrl.Do("SIGNAL NEWNYM"); err != nil {
		log.Printf("tor: %v", err)
	}
	t.keyMu.Lock()
	clear(t.held)
	t.keyMu.Unlock()
	t.applyKeys()
}
