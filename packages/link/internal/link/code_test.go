// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"sumo/link/internal/paircode"
)

const testCode = "K7QM-2XPD-9RTA"

var testSeedWords = strings.TrimSpace(strings.Repeat("abandon ", 23)) + " art"

// codeHarness: a harness whose next code is testCode, and that code's keys known to the fake tor.
func codeHarness(t *testing.T) (*harness, paircode.Keys) {
	h := newHarness(t)
	k, err := paircode.Derive(strings.ReplaceAll(testCode, "-", ""))
	if err != nil {
		t.Fatal(err)
	}
	h.s.newCode = func() string { return testCode }
	h.tor.mu.Lock()
	h.tor.keyToID[k.OnionKey] = k.OnionID
	h.tor.mu.Unlock()
	return h, k
}

// qrText is the QR's whole text, as the browser makes it (sync words added).
func (h *harness) qrText() string {
	code, out := h.ctlDo("POST", "/control/pair/start", nil)
	if code != 200 {
		h.t.Fatalf("pair/start: %d %v", code, out)
	}
	return out["payload"].(string) + "&seed=" + strings.ReplaceAll(url.QueryEscape(testSeedWords), "+", "%20")
}

func (h *harness) codeTarget(k paircode.Keys) string {
	h.s.mu.Lock()
	defer h.s.mu.Unlock()
	for _, cs := range h.s.codes {
		if cs.keys.OnionID == k.OnionID {
			return cs.target
		}
	}
	return ""
}

// readPage reads a code's page; 0 when nothing listens there any more.
func readPage(t *testing.T, target, token string) (int, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest("GET", "http://"+target+paircode.Path, nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func waitGone(t *testing.T, h *harness, id string) {
	t.Helper()
	for range 40 {
		if h.tor.clients(id) == nil {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("the code's address %s is still in tor", id)
}

func TestACodeServesThePairingsTextOnceThenItsAddressGoes(t *testing.T) {
	h, k := codeHarness(t)
	text := h.qrText()
	code, out := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": text})
	if code != 200 || out["code"] != testCode || out["expires"] == "" {
		t.Fatalf("pair/code: %d %v", code, out)
	}
	if c := h.tor.clients(k.OnionID); len(c) != 1 || c[0] != k.Client.Public {
		t.Fatalf("the code's address takes %v, want only the code's client key", c)
	}
	target := h.codeTarget(k)
	if code, _ := readPage(t, target, "wrong"); code != http.StatusUnauthorized {
		t.Fatalf("a wrong token: %d", code)
	}
	code, page := readPage(t, target, k.PageToken)
	if code != 200 || page["text"] != text {
		t.Fatalf("page: %d %v", code, page)
	}
	if code, _ := readPage(t, target, k.PageToken); code == 200 {
		t.Fatal("the text was served twice")
	}
	waitGone(t, h, k.OnionID)
	// The pairing itself is untouched: the text still pairs, as a scanned QR.
	u, _ := url.Parse(text)
	if code, out := h.pair(u.Query().Get("bt"), newPhone(t)); code != 200 {
		t.Fatalf("pair with the served text: %d %v", code, out)
	}
}

func TestACodeIsMadeOnlyForALivePairingOfThisPC(t *testing.T) {
	h, _ := codeHarness(t)
	text := h.qrText()
	u, _ := url.Parse(text)
	q := u.Query()
	swap := func(k, v string) string {
		q2 := url.Values{}
		for key, vals := range q {
			q2[key] = vals
		}
		q2.Set(k, v)
		return "sumo-link://pair?" + q2.Encode()
	}
	for name, c := range map[string]struct {
		text string
		want int
	}{
		"another token":   {swap("bt", strings.Repeat("ab", 32)), 404},
		"another address": {swap("onion", strings.Repeat("a", 56)+".onion"), 404},
		"not a pairing":   {"https://example.com/?bt=" + q.Get("bt"), 400},
		"a bad seed":      {swap("seed", "one two"), 400},
		"no text":         {"", 400},
	} {
		if code, out := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": c.text}); code != c.want {
			t.Errorf("%s: %d %v, want %d", name, code, out, c.want)
		}
	}
	if code, _ := h.do(h.ctl.URL, "POST", "/control/pair/code", "wrong", map[string]string{"text": text}); code != 401 {
		t.Fatalf("without the control token: %d", code)
	}
}

func TestACodeEndsWithItsPairing(t *testing.T) {
	// Expired: the sweep takes the address down.
	h, k := codeHarness(t)
	if code, out := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": h.qrText()}); code != 200 {
		t.Fatalf("pair/code: %d %v", code, out)
	}
	h.now = h.now.Add(11 * time.Minute)
	h.s.Sweep()
	waitGone(t, h, k.OnionID)
	if target := h.codeTarget(k); target != "" {
		t.Fatal("an expired code is still listed")
	}

	// Used by its QR: the code goes with it.
	h, k = codeHarness(t)
	text := h.qrText()
	if code, out := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": text}); code != 200 {
		t.Fatalf("pair/code: %d %v", code, out)
	}
	u, _ := url.Parse(text)
	if code, out := h.pair(u.Query().Get("bt"), newPhone(t)); code != 200 {
		t.Fatalf("pair: %d %v", code, out)
	}
	waitGone(t, h, k.OnionID)
	if code, _ := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": text}); code != 404 {
		t.Fatalf("a code for a used pairing: %d", code)
	}
}

func TestASecondCodeForAPairingReplacesTheFirst(t *testing.T) {
	h, k := codeHarness(t)
	text := h.qrText()
	if code, _ := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": text}); code != 200 {
		t.Fatal("first code")
	}
	first := h.codeTarget(k)
	k2, _ := paircode.Derive("K7QM2XPD9RTB")
	h.s.newCode = func() string { return "K7QM-2XPD-9RTB" }
	h.tor.mu.Lock()
	h.tor.keyToID[k2.OnionKey] = k2.OnionID
	h.tor.mu.Unlock()
	if code, _ := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": text}); code != 200 {
		t.Fatal("second code")
	}
	waitGone(t, h, k.OnionID)
	if code, _ := readPage(t, first, k.PageToken); code == 200 {
		t.Fatal("the first code still serves")
	}
	if c := h.tor.clients(k2.OnionID); len(c) != 1 {
		t.Fatal("the second code has no address")
	}
}

func TestShutdownEndsTheCodes(t *testing.T) {
	h, k := codeHarness(t)
	if code, _ := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": h.qrText()}); code != 200 {
		t.Fatal("pair/code")
	}
	h.s.Shutdown()
	if h.tor.clients(k.OnionID) != nil {
		t.Fatal("the code's address outlived the helper")
	}
}

// Close on the settings page withdraws the pairing: its code's address goes, the QR's token pairs
// nothing, and a new code for it is refused.
func TestCloseWithdrawsThePairingAndItsCode(t *testing.T) {
	h, k := codeHarness(t)
	text := h.qrText()
	if code, out := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": text}); code != 200 {
		t.Fatalf("pair/code: %d %v", code, out)
	}
	if code, out := h.ctlDo("POST", "/control/pair/cancel", map[string]string{"text": text}); code != 200 {
		t.Fatalf("pair/cancel: %d %v", code, out)
	}
	waitGone(t, h, k.OnionID)
	u, _ := url.Parse(text)
	if code, _ := h.pair(u.Query().Get("bt"), newPhone(t)); code == 200 {
		t.Fatal("a withdrawn pairing still pairs")
	}
	if code, _ := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": text}); code != 404 {
		t.Fatalf("a code for a withdrawn pairing: %d", code)
	}
	if code, _ := h.ctlDo("POST", "/control/pair/cancel", map[string]string{"text": text}); code != 404 {
		t.Fatalf("withdrawn twice: %d", code)
	}
	if code, _ := h.ctlDo("POST", "/control/pair/cancel", map[string]string{"text": "sumo-link://pair?v=1&bt=x"}); code != 404 {
		t.Fatalf("an unknown pairing: %d", code)
	}
}

// A code's address goes at its expiry to the second, not at the next minute's sweep.
func TestACodeEndsAtItsExpiryWithoutASweep(t *testing.T) {
	h, k := codeHarness(t)
	h.s.cfg.PairTTL = time.Second
	if code, out := h.ctlDo("POST", "/control/pair/code", map[string]string{"text": h.qrText()}); code != 200 {
		t.Fatalf("pair/code: %d %v", code, out)
	}
	if h.tor.clients(k.OnionID) == nil {
		t.Fatal("the code's address is not up")
	}
	waitGone(t, h, k.OnionID) // up to 4 s, no Sweep called
}
