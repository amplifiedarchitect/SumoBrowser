// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"sumo/link/internal/keys"
	"sumo/link/internal/tor"
)

// fakeTor records the onion services the server asks for.
type fakeTor struct {
	mu       sync.Mutex
	n        int
	services map[string][]string // id -> client keys
	keyToID  map[string]string
}

func newFakeTor() *fakeTor {
	return &fakeTor{services: map[string][]string{}, keyToID: map[string]string{}}
}

func (f *fakeTor) AddOnion(key, target string, clients []string) (tor.Onion, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	o := tor.Onion{}
	if key == "" {
		f.n++
		key = fmt.Sprintf("ED25519-V3:key%d", f.n)
		o.PrivateKey = key
		f.keyToID[key] = fmt.Sprintf("onion%d", f.n)
	}
	o.ServiceID = f.keyToID[key]
	f.services[o.ServiceID] = append([]string{}, clients...)
	return o, nil
}

func (f *fakeTor) DelOnion(id string) error {
	f.mu.Lock()
	delete(f.services, id)
	f.mu.Unlock()
	return nil
}

func (f *fakeTor) Bootstrap() (int, error) { return 100, nil }

func (f *fakeTor) clients(id string) []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.services[id]
}

type harness struct {
	t     *testing.T
	s     *Server
	tor   *fakeTor
	now   time.Time
	phone *httptest.Server
	ctl   *httptest.Server
	links fakeGroup // the other computers this one can link to
}

func newHarness(t *testing.T) *harness {
	h := &harness{t: t, tor: newFakeTor(), now: time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)}
	s, err := New(Config{DataDir: t.TempDir(), Version: "test", Now: func() time.Time { return h.now }})
	if err != nil {
		t.Fatal(err)
	}
	h.s = s
	h.phone = httptest.NewServer(s.phoneHandler())
	h.ctl = httptest.NewServer(s.controlHandler())
	t.Cleanup(func() { h.phone.Close(); h.ctl.Close() })
	if err := s.SetTor(h.tor); err != nil {
		t.Fatal(err)
	}
	return h
}

func (h *harness) do(base, method, path, token string, body any) (int, map[string]any) {
	h.t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, base+path, rd)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func (h *harness) ctlDo(method, path string, body any) (int, map[string]any) {
	return h.do(h.ctl.URL, method, path, h.s.controlToken, body)
}

// pairStart returns the QR's bootstrap private key and token.
func (h *harness) pairStart() (bk, bt string) {
	code, out := h.ctlDo("POST", "/control/pair/start", nil)
	if code != 200 {
		h.t.Fatalf("pair/start: %d %v", code, out)
	}
	u, err := url.Parse(out["payload"].(string))
	if err != nil || u.Scheme != "sumo-link" {
		h.t.Fatalf("payload %v", out["payload"])
	}
	q := u.Query()
	if q.Get("v") != "1" || !strings.HasSuffix(q.Get("onion"), ".onion") {
		h.t.Fatalf("payload %v", q)
	}
	return q.Get("bk"), q.Get("bt")
}

type phoneKeys struct {
	kp    keys.X25519
	token string
}

func newPhone(t *testing.T) phoneKeys {
	kp, err := keys.NewX25519()
	if err != nil {
		t.Fatal(err)
	}
	return phoneKeys{kp: kp, token: keys.Token(32)}
}

func (h *harness) pair(bt string, p phoneKeys) (int, map[string]any) {
	return h.do(h.phone.URL, "POST", "/link/pair", bt, map[string]string{
		"name": "Pixel", "client_pub": p.kp.Public, "token": p.token})
}

func (h *harness) liveClients() []string {
	h.s.reconfigure() // what reconfigureSoon does, now
	return h.tor.clients(h.s.st.OnionID)
}

func TestNoKeyNoService(t *testing.T) {
	h := newHarness(t)
	if len(h.tor.services) != 0 {
		t.Fatalf("a service with no client key: %v", h.tor.services)
	}
	code, st := h.ctlDo("GET", "/control/status", nil)
	if code != 200 || st["onion"] != "" || st["running"] != true {
		t.Fatalf("status %d %v", code, st)
	}
}

func TestControlNeedsToken(t *testing.T) {
	h := newHarness(t)
	if code, _ := h.do(h.ctl.URL, "GET", "/control/status", "wrong", nil); code != 401 {
		t.Fatalf("wrong token: %d", code)
	}
	if code, _ := h.do(h.ctl.URL, "GET", "/control/status", "", nil); code != 401 {
		t.Fatalf("no token: %d", code)
	}
}

func TestPairingIsOneTimeAndSwapsKeys(t *testing.T) {
	h := newHarness(t)
	bk, bt := h.pairStart()
	bootPub, _ := keys.PublicFromPrivate(bk)
	if c := h.tor.clients(h.s.st.OnionID); !slices.Equal(c, []string{bootPub}) {
		t.Fatalf("QR key not on the service: %v", c)
	}
	p := newPhone(t)
	code, out := h.pair(bt, p)
	if code != 200 || out["device_id"] == "" {
		t.Fatalf("pair: %d %v", code, out)
	}
	// The phone's own key replaces the QR's.
	if c := h.liveClients(); !slices.Equal(c, []string{p.kp.Public}) {
		t.Fatalf("after pairing the service reads %v, want only the phone's key", c)
	}
	// The QR is spent.
	if code, _ := h.pair(bt, newPhone(t)); code != 401 {
		t.Fatalf("a used QR paired again: %d", code)
	}
	// The phone's token works; the QR token is not a device token.
	if code, info := h.do(h.phone.URL, "GET", "/link/info", p.token, nil); code != 200 || info["device_id"] != out["device_id"] {
		t.Fatalf("info: %d %v", code, info)
	}
	if code, _ := h.do(h.phone.URL, "GET", "/link/info", bt, nil); code != 401 {
		t.Fatalf("QR token used as device token: %d", code)
	}
}

func TestPairingExpires(t *testing.T) {
	h := newHarness(t)
	_, bt := h.pairStart()
	h.now = h.now.Add(11 * time.Minute)
	if code, _ := h.pair(bt, newPhone(t)); code != 401 {
		t.Fatalf("an 11-minute-old QR paired: %d", code)
	}
	h.s.Sweep()
	if len(h.s.st.Pairings) != 0 || len(h.tor.services) != 0 {
		t.Fatalf("expired QR key still served: %v %v", h.s.st.Pairings, h.tor.services)
	}
}

func TestRotation(t *testing.T) {
	h := newHarness(t)
	_, bt := h.pairStart()
	p := newPhone(t)
	h.pair(bt, p)
	if _, info := h.do(h.phone.URL, "GET", "/link/info", p.token, nil); info["rotate_due"] != false {
		t.Fatalf("new key due: %v", info)
	}
	h.now = h.now.Add(31 * 24 * time.Hour)
	if _, info := h.do(h.phone.URL, "GET", "/link/info", p.token, nil); info["rotate_due"] != true {
		t.Fatalf("31-day-old key not due: %v", info)
	}
	next := newPhone(t)
	if code, _ := h.do(h.phone.URL, "POST", "/link/rotate", p.token, map[string]string{
		"client_pub": next.kp.Public, "token": next.token}); code != 200 {
		t.Fatalf("rotate: %d", code)
	}
	if c := h.liveClients(); !slices.Contains(c, p.kp.Public) || !slices.Contains(c, next.kp.Public) {
		t.Fatalf("during rotation both keys must work: %v", c)
	}
	// The old token still works until the new one is used.
	if code, _ := h.do(h.phone.URL, "GET", "/link/info", p.token, nil); code != 200 {
		t.Fatalf("old token during rotation: %d", code)
	}
	if code, info := h.do(h.phone.URL, "GET", "/link/info", next.token, nil); code != 200 || info["rotate_due"] != false {
		t.Fatalf("new token: %d %v", code, info)
	}
	if code, _ := h.do(h.phone.URL, "GET", "/link/info", p.token, nil); code != 401 {
		t.Fatalf("old token after rotation: %d", code)
	}
	if c := h.liveClients(); !slices.Equal(c, []string{next.kp.Public}) {
		t.Fatalf("old key kept after rotation: %v", c)
	}
}

func TestRemoveDevice(t *testing.T) {
	h := newHarness(t)
	_, bt1 := h.pairStart()
	a := newPhone(t)
	_, out := h.pair(bt1, a)
	_, bt2 := h.pairStart()
	b := newPhone(t)
	h.pair(bt2, b)
	h.liveClients()
	code, _ := h.ctlDo("DELETE", "/control/devices/"+out["device_id"].(string), nil)
	if code != 200 {
		t.Fatalf("remove: %d", code)
	}
	if c := h.tor.clients(h.s.st.OnionID); !slices.Equal(c, []string{b.kp.Public}) {
		t.Fatalf("removed phone's key still served: %v", c)
	}
	if code, _ := h.do(h.phone.URL, "GET", "/link/info", a.token, nil); code != 401 {
		t.Fatalf("removed phone's token works: %d", code)
	}
	if code, _ := h.do(h.phone.URL, "GET", "/link/info", b.token, nil); code != 200 {
		t.Fatalf("other phone refused: %d", code)
	}
}

func TestResetAddress(t *testing.T) {
	h := newHarness(t)
	_, bt := h.pairStart()
	p := newPhone(t)
	h.pair(bt, p)
	h.liveClients()
	old := h.s.st.OnionID
	code, out := h.ctlDo("POST", "/control/reset-address", nil)
	if code != 200 || out["onion"] == old+".onion" {
		t.Fatalf("reset: %d %v", code, out)
	}
	newID := h.s.st.OnionID
	if h.tor.clients(old) == nil || h.tor.clients(newID) == nil {
		t.Fatalf("both addresses must answer for 7 days: %v", h.tor.services)
	}
	if _, info := h.do(h.phone.URL, "GET", "/link/info", p.token, nil); info["onion"] != newID+".onion" {
		t.Fatalf("phone not told the new address: %v", info)
	}
	h.now = h.now.Add(8 * 24 * time.Hour)
	h.s.Sweep()
	if h.tor.clients(old) != nil {
		t.Fatalf("old address still served after 7 days")
	}
}

func TestAddressSurvivesRestart(t *testing.T) {
	h := newHarness(t)
	_, bt := h.pairStart()
	p := newPhone(t)
	h.pair(bt, p)
	h.liveClients()
	id := h.s.st.OnionID
	s2, err := New(Config{DataDir: h.s.cfg.DataDir, Version: "test", Now: func() time.Time { return h.now }})
	if err != nil {
		t.Fatal(err)
	}
	ft := newFakeTor()
	ft.keyToID = h.tor.keyToID
	if err := s2.SetTor(ft); err != nil {
		t.Fatal(err)
	}
	if s2.st.OnionID != id || !slices.Equal(ft.clients(id), []string{p.kp.Public}) {
		t.Fatalf("after a restart: id %s (want %s), clients %v", s2.st.OnionID, id, ft.clients(id))
	}
}

func TestAITargetOnlyLocal(t *testing.T) {
	h := newHarness(t)
	for _, bad := range []string{"http://192.168.1.5:8080/v1", "http://example.com/v1", "file:///etc/passwd",
		"http://user:pw@127.0.0.1:8080/v1", "http://127.0.0.1.example.com/v1"} {
		if code, _ := h.ctlDo("POST", "/control/ai-target", map[string]string{"url": bad}); code != 400 {
			t.Errorf("%s accepted: %d", bad, code)
		}
	}
	for _, good := range []string{"http://127.0.0.1:8080/v1", "http://localhost:11434/v1", "http://[::1]:1234/v1/"} {
		if code, _ := h.ctlDo("POST", "/control/ai-target", map[string]string{"url": good}); code != 200 {
			t.Errorf("%s refused: %d", good, code)
		}
	}
}

func TestAIProxyStreamsAndStripsToken(t *testing.T) {
	h := newHarness(t)
	var gotAuth, gotPath string
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth, gotPath = r.Header.Get("Authorization"), r.URL.Path
		if r.URL.Path == "/v1/models" {
			_, _ = io.WriteString(w, `{"data":[{"id":"qwen"}]}`)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for i := 0; i < 3; i++ {
			fmt.Fprintf(w, "data: {\"n\":%d}\n\n", i)
			w.(http.Flusher).Flush()
			time.Sleep(200 * time.Millisecond)
		}
		_, _ = io.WriteString(w, "data: [DONE]\n\n")
	}))
	defer model.Close()
	_, bt := h.pairStart()
	p := newPhone(t)
	h.pair(bt, p)
	if code, _ := h.do(h.phone.URL, "POST", "/ai/v1/chat/completions", p.token, map[string]any{}); code != 503 {
		t.Fatalf("no target: %d", code)
	}
	h.ctlDo("POST", "/control/ai-target", map[string]string{"url": model.URL + "/v1"})
	_, info := h.do(h.phone.URL, "GET", "/link/info", p.token, nil)
	if info["ai"] != "ok" || fmt.Sprint(info["models"]) != "[qwen]" {
		t.Fatalf("info: %v", info)
	}
	req, _ := http.NewRequest("POST", h.phone.URL+"/ai/v1/chat/completions", strings.NewReader(`{"stream":true}`))
	req.Header.Set("Authorization", "Bearer "+p.token)
	start := time.Now()
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	first, err := bufio.NewReader(resp.Body).ReadString('\n')
	if err != nil || !strings.HasPrefix(first, "data: {\"n\":0}") {
		t.Fatalf("first line %q %v", first, err)
	}
	if d := time.Since(start); d > 400*time.Millisecond {
		t.Fatalf("first event after %v: not streamed", d)
	}
	if gotAuth != "" || gotPath != "/v1/chat/completions" {
		t.Fatalf("model saw auth %q path %q", gotAuth, gotPath)
	}
	// Unpaired requests never reach the model.
	if code, _ := h.do(h.phone.URL, "POST", "/ai/v1/chat/completions", "nope", map[string]any{}); code != 401 {
		t.Fatalf("unpaired AI request: %d", code)
	}
}

func TestStateFileHoldsNoSecrets(t *testing.T) {
	h := newHarness(t)
	bk, bt := h.pairStart()
	p := newPhone(t)
	h.pair(bt, p)
	b, err := os.ReadFile(h.s.statePath)
	if err != nil {
		t.Fatal(err)
	}
	for _, secret := range []string{p.token, p.kp.Private, bk, bt, h.s.controlToken} {
		if bytes.Contains(b, []byte(secret)) {
			t.Fatalf("state.json holds a secret: %s...", secret[:8])
		}
	}
}
