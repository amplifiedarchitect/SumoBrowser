// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// computers is what this computer says of those it is linked to, by their numbers.
func (h *harness) computers() map[int]map[string]any {
	_, out := h.ctlDo("GET", "/control/linked", nil)
	all := map[int]map[string]any{}
	list, _ := out["computers"].([]any)
	for _, c := range list {
		c := c.(map[string]any)
		all[int(c["id"].(float64))] = c
	}
	return all
}

func (h *harness) link(want int) {
	h.t.Helper()
	code, out := h.ctlDo("POST", "/control/linked", map[string]string{"code": "K7QM-2XPD-9RTA"})
	if code != 200 || out["id"] != float64(want) {
		h.t.Fatalf("link: %d %v, want computer %d", code, out, want)
	}
}

func TestAComputerLinksToSeveral(t *testing.T) {
	h, first := linkedHarness(t)
	h.link(1)
	h.link(2)
	second := h.links[1]

	h.ctlDo("POST", "/control/linked/1", map[string]string{"name": "  Studio  "})
	all := h.computers()
	if len(all) != 3 || all[1]["name"] != "Studio" || all[0]["name"] != "" || all[2]["name"] != "" {
		t.Fatalf("computers: %v", all)
	}
	if all[0]["can_sync"] != true || all[1]["can_sync"] != false {
		t.Fatalf("only computer 0 can sync: %v", all)
	}

	// Each one's model has its own address here.
	h.local("/link/secret1/ai/v1/config")
	h.local("/link/secret0/ai/v1/config")
	h.local("/link/secret1/ai/v1/config")
	h.local("/link/secret/ai/v1/config")
	if first.asked != 1 || second.asked != 2 || h.links[2].asked != 0 {
		t.Fatalf("asked %d, %d, %d", first.asked, second.asked, h.links[2].asked)
	}

	// Computer 0 goes: the others stay, this computer's own sync is its own, and it still pairs no device.
	h.ctlDo("POST", "/control/linked/sync", map[string]bool{"want": true})
	first.set(200, LinkSync{Sync: syncApproved, Chain: "c", Seed: "s"}, false)
	h.until("on", func() bool { return h.linkedSync() == linkOn })
	if code, out := h.ctlDo("DELETE", "/control/linked/0", nil); code != 200 || out["linked"] != true {
		t.Fatalf("unlink 0: %d %v", code, out)
	}
	if all = h.computers(); len(all) != 2 || all[1]["name"] != "Studio" || h.linkedSync() != "" {
		t.Fatalf("after unlink 0: %v, sync %q", all, h.linkedSync())
	}
	if code, _ := h.ctlDo("POST", "/control/linked/sync", map[string]bool{"want": true}); code != http.StatusConflict {
		t.Fatalf("sync with none to sync with: %d", code)
	}
	if code, _ := h.ctlDo("POST", "/control/pair/start", nil); code != http.StatusConflict {
		t.Fatalf("pairing while linked: %d", code)
	}

	h.link(0) // the free number, with no sync of the one before
	if h.linkedSync() != "" {
		t.Fatalf("a new link has sync %q", h.linkedSync())
	}
	h.ctlDo("DELETE", "/control/linked/1", nil)
	h.link(1)
	if name := h.computers()[1]["name"]; name != "" {
		t.Fatalf("a new link has the name %q", name)
	}

	for _, id := range []string{"0", "1", "2"} {
		if code, out := h.ctlDo("DELETE", "/control/linked/"+id, nil); code != 200 || out["linked"] != (id != "2") {
			t.Fatalf("unlink %s: %d %v", id, code, out)
		}
	}
	if code, _ := h.ctlDo("POST", "/control/pair/start", nil); code != 200 {
		t.Fatalf("pairing after the last unlink: %d", code)
	}
}

func TestALinkedComputerThatIsOffIsSaidToBe(t *testing.T) {
	shorten(t, &linkSilentAfter, 150*time.Millisecond)
	shorten(t, &linkSlowAfter, 400*time.Millisecond)
	shorten(t, &linkLookEvery, 10*time.Millisecond)
	h, f := linkedHarness(t)
	state := func() any { return h.computers()[0]["state"] }
	off := func(gone bool) { f.mu.Lock(); f.gone = gone; f.mu.Unlock() }
	if state() != "connected" {
		t.Fatalf("state %v", state())
	}
	time.Sleep(200 * time.Millisecond)
	off(true)
	if state() != "connecting" { // one lost answer is not enough
		t.Fatalf("state %v just after the last answer", state())
	}
	began := time.Now()
	h.until("unreachable", func() bool { return state() == "unreachable" })
	if d := time.Since(began); d < 100*time.Millisecond || d > 350*time.Millisecond {
		t.Fatalf("unreachable after %v", d)
	}
	off(false)
	h.until("connected again", func() bool { return state() == "connected" })
}

func TestTheLinksOfBeforeStartAtLaunch(t *testing.T) {
	h := newHarness(t)
	opened := fakeGroup{}
	h.s.cfg.NewLinks = func(string, []byte) LinkGroup { return opened }
	h.s.StartLink()
	if len(opened) != 0 {
		t.Fatalf("opened %v without a pairing", opened)
	}
	for _, n := range []int{0, 3} {
		if err := os.MkdirAll(filepath.Dir(h.s.linkState(n)), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(h.s.linkState(n), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Join(h.s.linkDir(), "pcs", "2"), 0o700); err != nil { // unlinked before
		t.Fatal(err)
	}
	h.s.StartLink()
	t.Cleanup(h.s.stopLinks)
	if len(opened) != 2 || opened[0] == nil || opened[3] == nil {
		t.Fatalf("opened %v, want 0 and 3", opened)
	}
}
