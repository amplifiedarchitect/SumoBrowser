// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeHost is the linked half with the other computer behind it: what that computer would answer.
type fakeHost struct {
	mu     sync.Mutex
	code   int
	answer LinkSync
	calls  []string
	synced int // sync requests that reached the other computer
	deny   bool
	free   bool // not paired yet
	gone   bool // does not answer
	secret string
	asked  int // requests to its model
}

func (f *fakeHost) Status() LinkStatus {
	f.mu.Lock()
	defer f.mu.Unlock()
	return LinkStatus{Paired: !f.free, Reachable: !f.free && !f.gone, TorProgress: 100}
}

// fakeGroup gives each number a fakeHost; those it was not given are free.
type fakeGroup map[int]*fakeHost

func (g fakeGroup) Open(n int) (LinkHalf, error) {
	if g[n] == nil {
		g[n] = &fakeHost{code: 200, free: true, secret: fmt.Sprintf("secret%d", n)}
	}
	return g[n], nil
}
func (g fakeGroup) Close(int) {}
func (g fakeGroup) Stop()     {}
func (f *fakeHost) ReadCode(context.Context, string) (string, int, error) {
	return "sumo-link://pair?v=1&onion=x.onion&seed=an+older+host+puts+one+in", 200, nil
}
func (f *fakeHost) Pair(context.Context, string, string) (int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.free = false
	return 200, nil
}
func (f *fakeHost) Unpair() error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.free = true
	return nil
}
func (f *fakeHost) AIPath() string { return "/link/" + f.secret + "/ai/v1" }
func (f *fakeHost) ServeAI(w http.ResponseWriter, _ *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked++
}
func (f *fakeHost) ServeSync(w http.ResponseWriter, _ *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.synced++
	if f.deny {
		w.WriteHeader(http.StatusForbidden)
	}
}

func (f *fakeHost) Call(_ context.Context, method, path string, body, out any) (int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	b, _ := json.Marshal(body)
	f.calls = append(f.calls, method+" "+path+" "+string(b))
	if strings.Contains(string(b), "true") && f.answer.Sync == "" {
		f.answer.Sync = syncAsked
	}
	*out.(*LinkSync) = f.answer
	return f.code, nil
}

func (f *fakeHost) set(code int, a LinkSync, deny bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.code, f.answer, f.deny = code, a, deny
}

func (f *fakeHost) called() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return strings.Join(f.calls, "\n")
}

func shorten(t *testing.T, v *time.Duration, d time.Duration) {
	old := *v
	*v = d
	t.Cleanup(func() { *v = old })
}

func linkedHarness(t *testing.T) (*harness, *fakeHost) {
	t.Helper()
	shorten(t, &linkSyncAskedEvery, 20*time.Millisecond)
	shorten(t, &linkSyncOnEvery, 20*time.Millisecond)
	h, _ := syncHarness(t)
	f := &fakeHost{code: 200, secret: "secret0"}
	h.links = fakeGroup{0: f}
	h.s.cfg.NewLinks = func(string, []byte) LinkGroup { return h.links }
	if _, err := h.s.openLink(0); err != nil { // paired before, as after a restart
		t.Fatal(err)
	}
	t.Cleanup(h.s.stopLinks)
	return h, f
}

func (h *harness) linkedSync() string {
	_, out := h.ctlDo("GET", "/control/linked", nil)
	s, _ := out["sync_state"].(string)
	return s
}

func (h *harness) until(what string, ok func() bool) {
	h.t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		if ok() {
			return
		}
	}
	h.t.Fatalf("never: %s", what)
}

func (h *harness) handoff() map[string]any {
	_, out := h.ctlDo("GET", "/control/sync-handoff", nil)
	return out
}

// local asks this computer's own sync port, as its browser does.
func (h *harness) local(path string) {
	req, _ := http.NewRequest("POST", "http://127.0.0.1"+path, nil)
	req.Host = "127.0.0.1:0"
	h.s.localHandler().ServeHTTP(discard{http.Header{}}, req)
}

type discard struct{ h http.Header }

func (d discard) Header() http.Header         { return d.h }
func (d discard) Write(b []byte) (int, error) { return len(b), nil }
func (d discard) WriteHeader(int)             {}

func TestALinkedComputerTakesNoSyncByItself(t *testing.T) {
	h, f := linkedHarness(t)
	own, _ := h.setChain()
	time.Sleep(100 * time.Millisecond)
	h.local("/v2/command/")
	if got := h.handoff(); got["chain_id"] != own || h.linkedSync() != "" || f.synced != 0 || f.called() != "" {
		t.Fatalf("handoff %v, state %q, %d sync requests, calls %q", got, h.linkedSync(), f.synced, f.called())
	}
}

func TestSyncComesWithTheApprovalAndLeavesWhenEitherSideEndsIt(t *testing.T) {
	theirs, seed := strings.Repeat("c", 64), strings.TrimSpace(strings.Repeat("zoo ", 24))
	h, f := linkedHarness(t)
	own, _ := h.setChain()
	if code, _ := h.ctlDo("POST", "/control/linked/sync", map[string]bool{"want": true}); code != 200 {
		t.Fatalf("ask: %d", code)
	}
	h.until("the ask is delivered", func() bool { return h.linkedSync() == linkAsked })
	h.local("/v2/command/")
	if f.synced != 0 || h.handoff()["chain_id"] != own {
		t.Fatal("asked, not approved: this computer already uses the other's chain")
	}
	approved := LinkSync{Sync: syncApproved, Chain: theirs, Seed: seed}
	f.set(200, approved, false)
	h.until("sync is on", func() bool { return h.linkedSync() == linkOn })
	h.local("/v2/command/")
	if got := h.handoff(); f.synced != 1 || got["chain_id"] != theirs || got["seed"] != seed || got["leave"] != nil {
		t.Fatalf("on: %d sync requests, handoff %v", f.synced, got)
	}
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": theirs, "seed": seed}); code != http.StatusConflict {
		t.Fatalf("this computer took the other's chain as its own: %d", code)
	}
	// Turned off there: a refused request is enough to notice.
	f.set(200, LinkSync{}, true)
	h.local("/v2/command/")
	h.until("sync is off", func() bool { return h.linkedSync() == "" })
	if got := h.handoff(); got["chain_id"] != own || got["leave"] != theirs {
		t.Fatalf("after the other side ended it: %v", got)
	}
	if code, _ := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": theirs, "seed": seed}); code != http.StatusConflict {
		t.Fatalf("a profile still on the left chain made it this computer's: %d", code)
	}
	// Asked again, approved, ended here: the other side hears it.
	h.ctlDo("POST", "/control/linked/sync", map[string]bool{"want": true})
	f.set(200, approved, false)
	h.until("sync is on again", func() bool { return h.linkedSync() == linkOn })
	h.ctlDo("POST", "/control/linked/sync", map[string]bool{"want": false})
	if h.linkedSync() != "" || h.handoff()["leave"] != theirs {
		t.Fatal("sync did not end here at once")
	}
	h.until("the other side hears it", func() bool { return strings.Contains(f.called(), `{"want":false}`) })
}

func TestAnOlderOtherComputerSaysItNeedsAnUpdate(t *testing.T) {
	h, f := linkedHarness(t)
	f.set(http.StatusNotFound, LinkSync{Sync: "x"}, false)
	h.ctlDo("POST", "/control/linked/sync", map[string]bool{"want": true})
	h.until("the ask ends", func() bool { return h.linkedSync() == "" })
	if _, out := h.ctlDo("GET", "/control/linked", nil); out["sync_error"] != errOldHost.Error() {
		t.Fatalf("no reason given: %v", out)
	}
}

func TestAComputerLinkedByAnOldVersionLeavesTheOthersSync(t *testing.T) {
	dir := t.TempDir()
	theirs := strings.Repeat("c", 64)
	b, _ := json.Marshal(State{LinkSeed: "old seed", LinkChain: theirs})
	if err := os.WriteFile(filepath.Join(dir, "state.json"), b, 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := New(Config{DataDir: dir, Version: "test"})
	if err != nil {
		t.Fatal(err)
	}
	if s.st.LinkSeed != "" || s.st.LinkChain != "" || s.st.LinkSync != "" || s.st.LinkLeave != theirs {
		t.Fatalf("state after the update: %+v", s.st)
	}
	saved, _ := os.ReadFile(filepath.Join(dir, "state.json"))
	if strings.Contains(string(saved), "old seed") {
		t.Fatal("the other computer's seed is still on this disk")
	}
}
