// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bytes"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sumo/link/internal/paircode"
)

// codePC is a computer serving text for code K7QM-2XPD-9RTA (paircode's page), reached without tor.
func codePC(t *testing.T, text string) string {
	t.Helper()
	k, err := paircode.Derive("K7QM2XPD9RTA")
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(paircode.NewPage(k, text, func(bool) {}))
	t.Cleanup(srv.Close)
	return srv.Listener.Addr().String()
}

func TestATypedCodeGivesThePairingsText(t *testing.T) {
	codeLookFor = 2 * time.Second
	text := testCode(t, testOnion, testSeed)
	h, base := newHelper(t, t.TempDir(), codePC(t, text))
	link := base + "/link/" + h.secret
	for _, typed := range []string{"", "K7QM-2XPD", "K7QM-2XPD-9RT0"} {
		if code, out := do(t, "POST", link+"/code", "", map[string]string{"code": typed}); code != 400 {
			t.Errorf("code %q: %d %v", typed, code, out)
		}
	}
	code, out := do(t, "POST", link+"/code", "", map[string]string{"code": "k7qm2xpd9rta"})
	if code != 200 || out["payload"] != text {
		t.Fatalf("a good code: %d %v", code, out)
	}
	if h.state() != nil {
		t.Fatal("reading a code paired the phone by itself")
	}
	if code, _ := do(t, "POST", link+"/code", "", map[string]string{"code": "K7QM-2XPD-9RTA"}); code != 404 {
		t.Fatalf("a used code: %d", code)
	}
}

func TestACodeThatServesNoPairingIsRefused(t *testing.T) {
	codeLookFor = 2 * time.Second
	h, base := newHelper(t, t.TempDir(), codePC(t, "https://example.com/"))
	if code, _ := do(t, "POST", base+"/link/"+h.secret+"/code", "", map[string]string{"code": "K7QM-2XPD-9RTA"}); code != 502 {
		t.Fatalf("a page that is no pairing: %d", code)
	}
}

func TestAWrongCodeLeavesThePairingAsItWas(t *testing.T) {
	codeLookFor = 2 * time.Second
	h, base, st := pairedHelper(t, "127.0.0.1:1") // nothing answers: the code's address does not exist
	before, _ := os.ReadFile(filepath.Join(h.cfg.Dir, "state.bin"))
	if code, out := do(t, "POST", base+"/link/"+h.secret+"/code", "", map[string]string{"code": "K7QM-2XPD-9RTA"}); code != 404 {
		t.Fatalf("a wrong code: %d %v", code, out)
	}
	after, _ := os.ReadFile(filepath.Join(h.cfg.Dir, "state.bin"))
	if !bytes.Equal(before, after) || h.state() == nil || h.state().DeviceID != st.DeviceID {
		t.Fatal("a wrong code changed the pairing")
	}
}
