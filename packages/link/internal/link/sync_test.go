// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeSync records what reaches the sync server.
type fakeSync struct {
	mu      sync.Mutex
	paths   []string
	auths   []string
	cleared []string
}

func (f *fakeSync) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.paths = append(f.paths, r.URL.Path)
	f.auths = append(f.auths, r.Header.Get("Authorization"))
	f.mu.Unlock()
	w.WriteHeader(http.StatusTeapot)
}

func (f *fakeSync) ClearChain(_ context.Context, id string) error {
	f.mu.Lock()
	f.cleared = append(f.cleared, id)
	f.mu.Unlock()
	return nil
}

func (f *fakeSync) Sweep(time.Time) {}

func syncHarness(t *testing.T) (*harness, *fakeSync) {
	t.Helper()
	h := newHarness(t)
	fs := &fakeSync{}
	h.s.AttachSync(fs)
	return h, fs
}

// rawDo sends a request with any Authorization value (go-sync's own token).
func (h *harness) rawDo(method, url, auth string) int {
	h.t.Helper()
	return h.rawDoAs("Chrome ANDROID-PHONE 160.0.8195.35 (sumo) channel(stable)", method, url, auth)
}

func (h *harness) rawDoAs(userAgent, method, url, auth string) int {
	h.t.Helper()
	req, _ := http.NewRequest(method, url, nil)
	req.Header.Set("User-Agent", userAgent)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	resp.Body.Close()
	return resp.StatusCode
}

func TestPhoneSyncRouteNeedsTheDeviceTokenInThePath(t *testing.T) {
	h, fs := syncHarness(t)
	_, bt := h.pairStart()
	p := newPhone(t)
	if code, _ := h.pair(bt, p); code != 200 {
		t.Fatalf("pair: %d", code)
	}
	// The paired phone's token in the path; go-sync's token in the header, untouched.
	if code := h.rawDo("POST", h.phone.URL+"/s/"+p.token+"/v2/command/", "Bearer gosync-token"); code != http.StatusTeapot {
		t.Fatalf("paired phone: %d", code)
	}
	if code := h.rawDo("GET", h.phone.URL+"/s/"+p.token+"/v2/notify?since=1", "Bearer gosync-token"); code != http.StatusTeapot {
		t.Fatalf("paired phone notify: %d", code)
	}
	fs.mu.Lock()
	paths, auths := append([]string{}, fs.paths...), append([]string{}, fs.auths...)
	fs.mu.Unlock()
	if len(paths) != 2 || paths[0] != "/v2/command/" || paths[1] != "/v2/notify" {
		t.Fatalf("the sync server must see /v2/... without the token: %v", paths)
	}
	if auths[0] != "Bearer gosync-token" {
		t.Fatalf("go-sync's token must pass through: %v", auths)
	}
	// A wrong token, no token, and the bare /v2/ path never reach the sync server.
	for _, u := range []string{"/s/" + strings.Repeat("x", 43) + "/v2/command/", "/s//v2/command/", "/v2/command/"} {
		if code := h.rawDo("POST", h.phone.URL+u, "Bearer gosync-token"); code == http.StatusTeapot {
			t.Fatalf("%s reached the sync server", u)
		}
	}
	// A removed phone's token is refused.
	h.s.mu.Lock()
	id := h.s.st.Devices[0].ID
	h.s.mu.Unlock()
	if code, _ := h.ctlDo("DELETE", "/control/devices/"+id, nil); code != 200 {
		t.Fatalf("remove: %d", code)
	}
	if code := h.rawDo("POST", h.phone.URL+"/s/"+p.token+"/v2/command/", "Bearer gosync-token"); code != http.StatusUnauthorized {
		t.Fatalf("removed phone: want 401, got %d", code)
	}
}

func TestSyncChainSetOnceThenReset(t *testing.T) {
	h, fs := syncHarness(t)
	a, b := strings.Repeat("a", 64), strings.Repeat("b", 64)
	if _, st := h.ctlDo("GET", "/control/status", nil); st["sync"] != "no-chain" {
		t.Fatalf("status before a chain: %v", st["sync"])
	}
	for _, bad := range []string{"", "xyz", strings.Repeat("g", 64), strings.Repeat("a", 63)} {
		if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": bad}); code != 400 {
			t.Fatalf("chain %q: want 400, got %d", bad, code)
		}
	}
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": strings.ToUpper(a)}); code != 200 {
		t.Fatalf("set chain: %d", code)
	}
	if h.s.SyncChain() != a {
		t.Fatalf("chain stored as %q", h.s.SyncChain())
	}
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": a}); code != 200 {
		t.Fatalf("same chain again: %d", code)
	}
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": b}); code != 409 {
		t.Fatalf("another chain without a reset: want 409, got %d", code)
	}
	if _, st := h.ctlDo("GET", "/control/status", nil); st["sync"] != "on" {
		t.Fatalf("status: %v", st["sync"])
	}
	code, out := h.ctlDo("POST", "/control/reset-encryption", map[string]string{"chain_id": b})
	if code != 200 || out["cleared"] != true || h.s.SyncChain() != b {
		t.Fatalf("reset: %d %v chain=%s", code, out, h.s.SyncChain())
	}
	fs.mu.Lock()
	cleared := append([]string{}, fs.cleared...)
	fs.mu.Unlock()
	if len(cleared) != 1 || cleared[0] != a {
		t.Fatalf("the old chain must be cleared: %v", cleared)
	}
	// The chain survives a restart (state.json), and it is not a secret.
	s2, err := New(Config{DataDir: h.s.cfg.DataDir, Version: "test"})
	if err != nil || s2.SyncChain() != b {
		t.Fatalf("after restart: %v %q", err, s2.SyncChain())
	}
}

func TestSyncHandoffAfterReset(t *testing.T) {
	h, _ := syncHarness(t)
	a, b := strings.Repeat("a", 64), strings.Repeat("b", 64)
	seed := strings.TrimSpace(strings.Repeat("abandon ", 23) + "art")
	seedA := strings.TrimSpace(strings.Repeat("zoo ", 23) + "wrong")
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": a}); code != 200 {
		t.Fatalf("set chain: %d", code)
	}
	if _, out := h.ctlDo("GET", "/control/sync-handoff", nil); out["chain_id"] != a || out["seed"] != "" {
		t.Fatalf("no seed given, none handed out: %v", out)
	}
	// The same chain again with its seed adds it (a browser that set the chain
	// before it sent seeds); another chain's request still fails.
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": a, "seed": seedA}); code != 200 {
		t.Fatalf("same chain with seed: %d", code)
	}
	if _, out := h.ctlDo("GET", "/control/sync-handoff", nil); out["seed"] != seedA {
		t.Fatalf("seed for the chain: %v", out)
	}
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": b, "seed": seed}); code != 409 {
		t.Fatalf("another chain: want 409, got %d", code)
	}
	for _, bad := range []string{"one two", strings.Repeat("Abc ", 24), strings.Repeat("a1 ", 24)} {
		if code, _ := h.ctlDo("POST", "/control/reset-encryption", map[string]string{"chain_id": b, "seed": bad}); code != 400 {
			t.Fatalf("seed %q: want 400, got %d", bad, code)
		}
	}
	if code, _ := h.ctlDo("POST", "/control/reset-encryption", map[string]string{"chain_id": b, "seed": "  " + seed + "\n"}); code != 200 {
		t.Fatalf("reset with seed: %d", code)
	}
	if _, out := h.ctlDo("GET", "/control/sync-handoff", nil); out["chain_id"] != b || out["seed"] != seed {
		t.Fatalf("hand-off after reset: %v", out)
	}
	// It survives a restart; the control token guards it.
	s2, err := New(Config{DataDir: h.s.cfg.DataDir, Version: "test"})
	if err != nil || s2.st.SyncSeed != seed {
		t.Fatalf("after restart: %v %q", err, s2.st.SyncSeed)
	}
}

func TestNoSyncInThisBuild(t *testing.T) {
	h := newHarness(t)
	if _, st := h.ctlDo("GET", "/control/status", nil); st["sync"] != "off" {
		t.Fatalf("status: %v", st["sync"])
	}
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": strings.Repeat("a", 64)}); code != 501 {
		t.Fatalf("sync-chain without sync: %d", code)
	}
}
