// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"sumo/link/internal/keys"
)

// The PC, over the onion: the phone's tor and its client key, and the phone's calls to the PC (pair,
// check, rotate, move), as cmd/linktest makes them.

var (
	errNotPaired = errors.New("not paired")
	errCodeUsed  = errors.New("this code has expired or was already used. Generate a new code on your PC")
)

// ErrSamePC: another link of the Group has that PC.
var ErrSamePC = errors.New("this phone is already connected to that PC")

// rotateWait: the PC adds the phone's new key 1.5 s after its rotate reply (a new descriptor); then the
// phone switches to it.
var rotateWait = 3 * time.Second

// errNoAnswer: the PC was not reached, so another try is worth it (unlike a refusal).
var errNoAnswer = errors.New("could not reach the PC over Tor")

// watched tells the helper what each request to the PC shows, so its status never waits for the next check.
type watched struct {
	http.RoundTripper
	h *Helper
}

func (w watched) RoundTrip(r *http.Request) (*http.Response, error) {
	resp, err := w.RoundTripper.RoundTrip(r)
	if err == nil || r.Context().Err() == nil {
		w.h.saw(r.URL.Host, resp, err)
	}
	return resp, err
}

func (h *Helper) saw(host string, resp *http.Response, err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	switch {
	case h.st == nil || host != h.st.Onion+".onion":
	case err == nil && resp.StatusCode != http.StatusUnauthorized:
		h.reachable, h.lastErr = true, ""
	case err != nil && h.reachable:
		h.reachable = false
		h.checkSoon()
	}
}

// checkSoon wakes checkLoop.
func (h *Helper) checkSoon() {
	select {
	case h.soon <- struct{}{}:
	default:
	}
}

// --- calls to the PC ---------------------------------------------------------

// call sends one request to the PC over the onion with token, retrying while tor builds the circuit (a
// connection error: the descriptor is fetched or being republished) until ctx ends. An HTTP answer ends
// it; out gets its JSON.
func (h *Helper) call(ctx context.Context, onion, token, method, path string, body, out any) (int, error) {
	var b []byte
	if body != nil {
		b, _ = json.Marshal(body)
	}
	client := &http.Client{Transport: h.rt}
	for {
		req, err := http.NewRequestWithContext(ctx, method, "http://"+onion+".onion"+path, bytes.NewReader(b))
		if err != nil {
			return 0, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set(kindHeader, h.kind())
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := client.Do(req)
		if err == nil {
			defer resp.Body.Close()
			_ = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(out)
			return resp.StatusCode, nil
		}
		select {
		case <-ctx.Done():
			return 0, fmt.Errorf("%w (%v)", errNoAnswer, err)
		case <-time.After(3 * time.Second):
		}
	}
}

// pcReply is what the PC answers on /link/pair, /link/rotate and /link/info.
type pcReply struct {
	DeviceID  string `json:"device_id"`
	Onion     string `json:"onion"`
	RotateDue bool   `json:"rotate_due"`
	SyncChain string `json:"sync_chain"`
	Error     string `json:"error"`
}

// pair completes a pairing: tor reads the onion with the QR's one-time key, the QR's
// token proves the scan, and the phone sends only the public half of its own new key. Returns the HTTP
// status for the app on failure.
func (h *Helper) pair(ctx context.Context, c Code, name string) (*State, int, error) {
	h.startTor()
	h.setKey(h, c.Onion, c.BK)
	ok := false
	defer func() {
		if !ok {
			h.setKey(h, "", "")
		}
	}()
	if err := h.waitTor(ctx); err != nil {
		return nil, http.StatusServiceUnavailable, err
	}
	kp, err := keys.NewX25519()
	if err != nil {
		return nil, http.StatusInternalServerError, err
	}
	tok := keys.Token(16)
	var out pcReply
	code, err := h.call(ctx, c.Onion, c.BT, http.MethodPost, "/link/pair",
		map[string]string{"name": name, "client_pub": kp.Public, "token": tok}, &out)
	switch {
	case err != nil:
		return nil, http.StatusGatewayTimeout, err
	case code == http.StatusUnauthorized:
		return nil, http.StatusUnauthorized, errCodeUsed
	case code != http.StatusOK || out.DeviceID == "":
		return nil, http.StatusBadGateway, fmt.Errorf("the PC returned error %d: %s", code, out.Error)
	}
	onion := c.Onion
	if o := strings.TrimSuffix(out.Onion, ".onion"); validOnion(o) {
		onion = o
	}
	now := time.Now().Unix()
	st := &State{Onion: onion, Private: kp.Private, Public: kp.Public, Token: tok, DeviceID: out.DeviceID,
		Paired: now, LastOK: now}
	if err := h.save(st); err != nil {
		return nil, http.StatusInternalServerError, fmt.Errorf("state.bin: %w", err)
	}
	ok = true
	h.setKey(h, onion, kp.Private) // the phone's own key from now on (the PC drops the QR's)
	h.mu.Lock()
	h.reachable, h.lastErr = true, ""
	h.mu.Unlock()
	return st, http.StatusOK, nil
}

// runCheck runs check under the one-operation lock.
func (h *Helper) runCheck(parent context.Context) error {
	ctx, done := h.beginOp(parent)
	defer done()
	err := h.check(ctx)
	if err != nil && !errors.Is(err, errNotPaired) {
		log.Printf("check: %v", err)
	}
	return err
}

// checkFirst, checkMost: the wait before the next check of a PC that does not answer, doubled each time.
var checkFirst, checkMost = 2 * time.Second, time.Minute

// checkLoop checks at start and every 30 minutes while paired, and keeps trying while the PC does not answer.
func (h *Helper) checkLoop() {
	again := checkFirst
	for {
		next := 30 * time.Minute
		if h.state() != nil && errors.Is(h.runCheck(h.ctx), errNoAnswer) {
			next = again
			again = min(again*2, checkMost)
		} else {
			again = checkFirst
		}
		select {
		case <-h.ctx.Done():
			return
		case <-h.soon:
		case <-time.After(next):
		}
	}
}

// check asks the PC for /link/info (up to 2 minutes), then rotates the key when the PC says it is due
// and follows the PC to a new address after "Reset link address".
func (h *Helper) check(ctx context.Context) error {
	st := h.state()
	if st == nil {
		return errNotPaired
	}
	info, err := h.info(ctx, st, 2*time.Minute)
	if err != nil {
		return err
	}
	if info.RotateDue {
		if err := h.rotate(ctx); err != nil {
			return h.record(err)
		}
	}
	if o := strings.TrimSuffix(info.Onion, ".onion"); validOnion(o) && o != h.state().Onion {
		return h.move(ctx, o)
	}
	return nil
}

// info asks the PC for /link/info as st, within limit, and records the outcome.
func (h *Helper) info(ctx context.Context, st *State, limit time.Duration) (pcReply, error) {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	var out pcReply
	err := h.waitTor(ctx)
	code := 0
	if err == nil {
		code, err = h.call(ctx, st.Onion, st.Token, http.MethodGet, "/link/info", nil, &out)
	}
	switch {
	case err != nil:
	case code == http.StatusUnauthorized:
		err = errors.New("the PC no longer recognizes this phone. Pair it again")
	case code != http.StatusOK:
		err = fmt.Errorf("the PC returned error %d: %s", code, out.Error)
	default:
		h.mu.Lock()
		h.syncChain = out.SyncChain
		h.mu.Unlock()
	}
	return out, h.record(err)
}

// record notes the outcome of a call to the PC (reachable, last_ok, error) and returns err.
func (h *Helper) record(err error) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.reachable = err == nil
	if err != nil {
		h.lastErr = err.Error()
		return err
	}
	h.lastErr = ""
	if h.st != nil {
		n := *h.st
		n.LastOK = time.Now().Unix()
		if err := h.saveLocked(&n); err != nil {
			log.Printf("state.bin: %v", err)
		}
	}
	return nil
}

// rotate gives the PC a new key and token over the open tunnel. The PC keeps both until
// the phone uses the new token, so the new ones are saved at once: from then on they are the phone's.
func (h *Helper) rotate(ctx context.Context) error {
	st := h.state()
	kp, err := keys.NewX25519()
	if err != nil {
		return err
	}
	tok := keys.Token(16)
	rctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	var out pcReply
	code, err := h.call(rctx, st.Onion, st.Token, http.MethodPost, "/link/rotate",
		map[string]string{"client_pub": kp.Public, "token": tok}, &out)
	cancel()
	if err == nil && code != http.StatusOK {
		err = fmt.Errorf("the PC returned error %d: %s", code, out.Error)
	}
	if err != nil {
		return fmt.Errorf("key rotation: %w", err)
	}
	n := *st
	n.Private, n.Public, n.Token = kp.Private, kp.Public, tok
	if err := h.save(&n); err != nil {
		return fmt.Errorf("key rotation: state.bin: %w", err)
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(rotateWait):
	}
	h.setKey(h, n.Onion, n.Private)
	if _, err := h.info(ctx, &n, 3*time.Minute); err != nil {
		return fmt.Errorf("after key rotation: %w", err)
	}
	log.Printf("key rotated")
	return nil
}

// move follows the PC to its new address after "Reset link address" (the old one answers for 7 days).
func (h *Helper) move(ctx context.Context, onion string) error {
	n := *h.state()
	n.Onion = onion
	if err := h.save(&n); err != nil {
		return h.record(fmt.Errorf("new address: state.bin: %w", err))
	}
	h.setKey(h, onion, n.Private)
	log.Printf("moved to the PC's new address")
	_, err := h.info(ctx, &n, 3*time.Minute)
	return err
}
