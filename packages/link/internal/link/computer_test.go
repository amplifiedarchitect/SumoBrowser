// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

const (
	winSyncUA    = "Chrome WIN 160.0.8195.35 (sumo) channel(stable)"
	winNotifyUA  = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/160.0.0.0 Safari/537.36"
	macSyncUA    = "Chrome MAC 160.0.8195.35 (sumo) channel(stable)"
	linuxSyncUA  = "Chrome LINUX 160.0.8195.35 (sumo) channel(stable)"
	iosSyncUA    = "Chrome IOS-PHONE 160.0.8195.35 (sumo) channel(stable)"
	droidNotify  = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/160.0.0.0 Mobile Safari/537.36"
	gosyncBearer = "Bearer gosync-token"
)

// as sends a request a device's helper would, naming its kind ("" for a helper from before kinds).
func (h *harness) as(kind, token, method, path string, body any) (int, map[string]any) {
	h.t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, h.phone.URL+path, bytes.NewReader(b))
	req.Header.Set("Authorization", "Bearer "+token)
	if kind != "" {
		req.Header.Set(kindHeader, kind)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer resp.Body.Close()
	out := map[string]any{}
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

// pairAs pairs a device: kind is what its helper says, chosen what the person at the host picked.
func (h *harness) pairAs(kind, chosen string) (token, id string) {
	h.t.Helper()
	code, out := h.ctlDo("POST", "/control/pair/start", map[string]string{"kind": chosen})
	if code != 200 {
		h.t.Fatalf("pair/start: %d %v", code, out)
	}
	payload, _ := out["payload"].(string)
	_, q, _ := strings.Cut(payload, "bt=")
	bt, _, _ := strings.Cut(q, "&")
	p := newPhone(h.t)
	code, out = h.as(kind, bt, "POST", "/link/pair",
		map[string]string{"name": "KITCHEN", "client_pub": p.kp.Public, "token": p.token})
	if code != 200 {
		h.t.Fatalf("pair: %d %v", code, out)
	}
	return p.token, out["device_id"].(string)
}

func (h *harness) setChain() (chain, seed string) {
	h.t.Helper()
	chain, seed = strings.Repeat("a", 64), strings.TrimSpace(strings.Repeat("abandon ", 24))
	if code, out := h.ctlDo("POST", "/control/sync-chain", map[string]string{"chain_id": chain, "seed": seed}); code != 200 {
		h.t.Fatalf("sync-chain: %d %v", code, out)
	}
	return chain, seed
}

func (h *harness) syncAs(ua, token string) int {
	return h.rawDoAs(ua, "POST", h.phone.URL+"/s/"+token+"/v2/command/", gosyncBearer)
}

func TestAComputerSyncsOnlyAfterBothSidesAgreed(t *testing.T) {
	h, _ := syncHarness(t)
	chain, seed := h.setChain()
	tok, id := h.pairAs(kindComputer, "")
	other, otherID := h.pairAs(kindComputer, kindComputer)
	refused := func(when string) {
		t.Helper()
		if code := h.syncAs(winSyncUA, tok); code != http.StatusForbidden {
			t.Fatalf("%s: sync answered %d, want 403", when, code)
		}
		if _, out := h.as(kindComputer, tok, "GET", "/link/sync", nil); out["seed"] != nil || out["chain_id"] != nil {
			t.Fatalf("%s: the seed or chain went over: %v", when, out)
		}
		if _, out := h.as(kindComputer, tok, "GET", "/link/info", nil); out["sync_chain"] != nil {
			t.Fatalf("%s: /link/info names the chain: %v", when, out)
		}
	}
	refused("just linked")
	if code, _ := h.ctlDo("POST", "/control/devices/"+id+"/sync", map[string]bool{"approved": true}); code != http.StatusConflict {
		t.Fatalf("approving a computer that did not ask: %d, want 409", code)
	}
	refused("approved without asking")
	if code, out := h.as(kindComputer, tok, "POST", "/link/sync", map[string]bool{"want": true}); code != 200 || out["sync"] != "asked" {
		t.Fatalf("ask: %d %v", code, out)
	}
	refused("asked, not approved")
	if code, out := h.ctlDo("POST", "/control/devices/"+id+"/sync", map[string]bool{"approved": true}); code != 200 {
		t.Fatalf("approve: %d %v", code, out)
	}
	if _, out := h.as(kindComputer, tok, "GET", "/link/sync", nil); out["sync"] != "approved" || out["chain_id"] != chain || out["seed"] != seed {
		t.Fatalf("approved, but the answer is %v", out)
	}
	if code := h.syncAs(winSyncUA, tok); code != http.StatusTeapot {
		t.Fatalf("approved, but sync answered %d", code)
	}
	if code := h.syncAs(macSyncUA, other); code != http.StatusForbidden {
		t.Fatalf("one computer's approval let another sync: %d", code)
	}
	// The other one too; then the first is turned off and the other goes on.
	h.as(kindComputer, other, "POST", "/link/sync", map[string]bool{"want": true})
	h.ctlDo("POST", "/control/devices/"+otherID+"/sync", map[string]bool{"approved": true})
	h.ctlDo("POST", "/control/devices/"+id+"/sync", map[string]bool{"approved": false})
	refused("turned off on the host")
	if code := h.syncAs(macSyncUA, other); code != http.StatusTeapot {
		t.Fatalf("turning one off stopped the other: %d", code)
	}
	// Ended by the linked computer itself.
	h.as(kindComputer, other, "POST", "/link/sync", map[string]bool{"want": false})
	if code := h.syncAs(macSyncUA, other); code != http.StatusForbidden {
		t.Fatalf("turned off on the linked computer: %d", code)
	}
}

func TestTurningSyncOffEndsAnOpenSyncRequest(t *testing.T) {
	h := newHarness(t)
	open := make(chan struct{})
	h.s.AttachSync(waitingSync{open})
	h.setChain()
	tok, id := h.pairAs(kindComputer, kindComputer)
	h.as(kindComputer, tok, "POST", "/link/sync", map[string]bool{"want": true})
	h.ctlDo("POST", "/control/devices/"+id+"/sync", map[string]bool{"approved": true})
	done := make(chan struct{})
	go func() { h.syncAs(winSyncUA, tok); close(done) }()
	<-open
	h.ctlDo("POST", "/control/devices/"+id+"/sync", map[string]bool{"approved": false})
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the open request went on after sync was turned off")
	}
}

// waitingSync holds each request until its context ends.
type waitingSync struct{ open chan struct{} }

func (f waitingSync) ServeHTTP(_ http.ResponseWriter, r *http.Request) {
	f.open <- struct{}{}
	<-r.Context().Done()
}
func (waitingSync) ClearChain(_ context.Context, _ string) error { return nil }
func (waitingSync) Sweep(time.Time)                              {}

func TestAnOldLinkedComputerIsRefusedByItsBrowsersName(t *testing.T) {
	for _, ua := range []string{winSyncUA, winNotifyUA, macSyncUA, linuxSyncUA} {
		h, fs := syncHarness(t)
		h.setChain()
		tok, id := h.pairAs("", "") // helper 0.2.11: says nothing
		if code := h.syncAs(ua, tok); code != http.StatusForbidden {
			t.Fatalf("%s: %d, want 403", ua, code)
		}
		if h.s.st.device(id).Kind != kindComputer {
			t.Fatalf("%s: not kept as a computer", ua)
		}
		if code := h.syncAs(droidNotify, tok); code != http.StatusForbidden {
			t.Fatalf("a known computer got in with a phone's name: %d", code)
		}
		if len(fs.paths) != 0 {
			t.Fatalf("the sync server saw %v", fs.paths)
		}
	}
}

func TestPhonesSyncAsBefore(t *testing.T) {
	h, _ := syncHarness(t)
	h.setChain()
	old, _ := h.pairAs("", "")
	now, _ := h.pairAs(kindPhone, kindPhone)
	for _, ua := range []string{droidNotify, iosSyncUA, "Chrome ANDROID-TABLET 160.0.8195.35"} {
		for _, tok := range []string{old, now} {
			if code := h.syncAs(ua, tok); code != http.StatusTeapot {
				t.Fatalf("a phone (%s) was refused: %d", ua, code)
			}
		}
	}
	unknown, _ := h.pairAs("", "")
	if code := h.syncAs("", unknown); code != http.StatusForbidden {
		t.Fatalf("a device that names no system: %d, want 403", code)
	}
}

func TestACodeForAComputerHoldsWhateverPairsToAComputersRules(t *testing.T) {
	h, _ := syncHarness(t)
	h.setChain()
	tok, id := h.pairAs("", kindComputer) // an old helper: says nothing
	if h.s.st.device(id).Kind != kindComputer {
		t.Fatalf("it is %q", h.s.st.device(id).Kind)
	}
	if code := h.syncAs(droidNotify, tok); code != http.StatusForbidden {
		t.Fatalf("it synced: %d", code)
	}
	// A computer that types a phone's code is a computer.
	_, id = h.pairAs(kindComputer, kindPhone)
	if h.s.st.device(id).Kind != kindComputer {
		t.Fatal("a computer with a phone's code counts as a phone")
	}
}

func TestAComputerReachesNoPhoneRoute(t *testing.T) {
	h := newHarness(t)
	tok, _ := h.pairAs(kindComputer, "")
	for _, r := range [][2]string{{"GET", "/agent/conversations"}, {"POST", "/agent/chat"},
		{"GET", "/agent/schedules/inbox"}, {"GET", "/link/cdp/next"}, {"GET", "/link/cdp/stream/x"}} {
		if code, out := h.as(kindComputer, tok, r[0], r[1], map[string]string{}); code != http.StatusForbidden {
			t.Errorf("%s %s: %d %v, want 403", r[0], r[1], code, out)
		}
	}
	phone, _ := h.pairAs("", "")
	if code, _ := h.as("", phone, "GET", "/link/sync", nil); code != http.StatusForbidden {
		t.Errorf("a phone on /link/sync: %d", code)
	}
}

func TestAComputerUsesTheAssistantWithNothingTicked(t *testing.T) {
	h := newHarness(t)
	tok, _ := h.pairAs(kindComputer, "")
	if code, out := h.as(kindComputer, tok, "GET", "/ai/v1/config", nil); code != 200 || out["state"] != "closed" {
		t.Fatalf("Sumo closed on the host: %d %v", code, out)
	}
	if code, out := h.as(kindComputer, tok, "POST", "/ai/v1/language-model", nil); code != http.StatusServiceUnavailable || out["error"] == nil {
		t.Fatalf("a request with Sumo closed: %d %v", code, out)
	}
	var got *http.Request
	var sent string
	agent := provingAgent(t, h, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got, sent = r, string(b)
		writeJSON(w, 200, map[string]string{"state": "ready"})
	})
	h.giveLaunchKey()
	h.s.mu.Lock()
	h.s.st.AgentTarget = agent.URL
	h.s.mu.Unlock()
	if code, out := h.as(kindComputer, tok, "GET", "/ai/v1/config", nil); code != 200 || out["state"] != "ready" {
		t.Fatalf("config: %d %v", code, out)
	}
	if code, _ := h.as(kindComputer, tok, "POST", "/ai/v1/language-model", map[string]string{"prompt": "hi"}); code != 200 {
		t.Fatalf("language-model: %d", code)
	}
	if got.URL.Path != "/sumo-link/language-model" || !strings.Contains(sent, `"hi"`) {
		t.Fatalf("the agent server got %s %s", got.URL.Path, sent)
	}
	if got.Header.Get("Authorization") != "" || got.Header.Get(kindHeader) != "" || got.Header.Get("Origin") != sumoAppOrigin ||
		got.Header.Get(launchKeyHeader) == "" || got.Header.Get(phoneCDPHeader) != "" {
		t.Fatalf("headers at the agent server: %v", got.Header)
	}
	if code, _ := h.as(kindComputer, tok, "GET", "/ai/v1/language-model", nil); code != http.StatusMethodNotAllowed {
		t.Fatalf("GET language-model: %d", code)
	}
	phone, _ := h.pairAs(kindPhone, "")
	if code, _ := h.as(kindPhone, phone, "GET", "/ai/v1/config", nil); code != http.StatusServiceUnavailable {
		t.Fatalf("a phone's /ai/v1 changed: %d", code)
	}
}

// A phone paired as a computer could do nothing with its assistant: it is told which code to use, and the code stays.
func TestAPhoneWithAComputersCodeIsToldSo(t *testing.T) {
	h := newHarness(t)
	_, out := h.ctlDo("POST", "/control/pair/start", map[string]string{"kind": kindComputer})
	_, q, _ := strings.Cut(out["payload"].(string), "bt=")
	bt, _, _ := strings.Cut(q, "&")
	p := newPhone(t)
	body := map[string]string{"name": "iPhone", "client_pub": p.kp.Public, "token": p.token}
	if code, out := h.as(kindPhone, bt, "POST", "/link/pair", body); code != http.StatusConflict || !strings.Contains(fmt.Sprint(out["error"]), "Code for a phone") {
		t.Errorf("a phone: %d %v", code, out)
	}
	if code, out := h.as(kindComputer, bt, "POST", "/link/pair", body); code != 200 {
		t.Errorf("the computer after it: %d %v", code, out)
	}
}
