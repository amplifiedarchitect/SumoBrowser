// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"sumo/link/internal/link"
	"sumo/link/internal/tor"
)

// fakeOnions stands in for the PC's tor: valid v3 addresses, no network.
type fakeOnions struct {
	mu sync.Mutex
	id map[string]string // key -> service id
}

var onions int // of every test PC: no two have the same one

func (f *fakeOnions) AddOnion(key, _ string, _ []string) (tor.Onion, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	o := tor.Onion{}
	if key == "" {
		onions++
		key = fmt.Sprintf("ED25519-V3:key%d", onions)
		o.PrivateKey = key
		f.id[key] = strings.Repeat(string(rune('b'+onions%24)), 55) + "d"
	}
	o.ServiceID = f.id[key]
	return o, nil
}
func (f *fakeOnions) DelOnion(string) error   { return nil }
func (f *fakeOnions) Bootstrap() (int, error) { return 100, nil }

// desktop is the PC's real sumo-link server (internal/link) on a fake tor and a fake clock.
type desktop struct {
	t   *testing.T
	s   *link.Server
	ci  link.ControlInfo
	mu  sync.Mutex
	now time.Time
}

func newDesktop(t *testing.T) *desktop {
	d := &desktop{t: t, now: time.Now()}
	dir := t.TempDir()
	s, err := link.New(link.Config{DataDir: dir, Version: "test", Now: d.clock})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Listen(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Shutdown)
	if err := s.SetTor(&fakeOnions{id: map[string]string{}}); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(link.ControlFile(dir))
	_ = json.Unmarshal(b, &d.ci)
	d.s = s
	return d
}

func (d *desktop) clock() time.Time {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.now
}

func (d *desktop) advance(by time.Duration) {
	d.mu.Lock()
	d.now = d.now.Add(by)
	d.mu.Unlock()
}

func (d *desktop) ctl(method, path string, body any) map[string]any {
	d.t.Helper()
	var out map[string]any
	d.call(method, path, body, &out)
	return out
}

func (d *desktop) call(method, path string, body, out any) {
	d.t.Helper()
	var rd *strings.Reader
	if body == nil {
		rd = strings.NewReader("")
	} else {
		b, _ := json.Marshal(body)
		rd = strings.NewReader(string(b))
	}
	req, _ := http.NewRequest(method, fmt.Sprintf("http://127.0.0.1:%d%s", d.ci.Port, path), rd)
	req.Header.Set("Authorization", "Bearer "+d.ci.Token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		d.t.Fatal(err)
	}
	defer resp.Body.Close()
	_ = json.NewDecoder(resp.Body).Decode(out)
	if resp.StatusCode != 200 {
		d.t.Fatalf("%s %s: %d", method, path, resp.StatusCode)
	}
}

// TestAgainstDesktop runs the helper's calls against the PC's real server: pairing with the QR, the
// rotation the PC asks for, the sync and AI routes with the phone's token, the address move, a used QR.
func TestAgainstDesktop(t *testing.T) {
	rotateWait = 0
	d := newDesktop(t)
	h, base := newHelper(t, t.TempDir(), fmt.Sprintf("127.0.0.1:%d", d.ci.PhonePort))
	api := base + "/link/" + h.secret

	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprintf(w, "data: auth=%q\n\n", r.Header.Get("Authorization"))
	}))
	defer model.Close()
	d.ctl("POST", "/control/ai-target", map[string]string{"url": model.URL + "/v1"})

	payload := d.ctl("POST", "/control/pair/start", nil)["payload"].(string)
	payload += "&seed=" + strings.ReplaceAll(testSeed, " ", "%20")
	code, out := do(t, "POST", api+"/pair", "", map[string]string{"payload": payload, "name": "Pixel"})
	if code != 200 || out["seed"] != testSeed || out["device_id"] == "" || !strings.HasSuffix(out["onion"].(string), ".onion") {
		t.Fatalf("pair: %d %v", code, out)
	}
	st := h.state()
	raw, _ := os.ReadFile(h.statePath)
	if fi, _ := os.Stat(h.statePath); fi.Mode().Perm() != 0o600 || strings.Contains(string(raw), "abandon") || strings.Contains(string(raw), st.Token) || len(st.Token) != 32 {
		t.Errorf("state.bin: %v, %d bytes", fi.Mode().Perm(), len(raw))
	}
	var devs []link.DeviceView
	d.call("GET", "/control/devices", nil, &devs)
	if len(devs) != 1 || devs[0].Name != "Pixel" || devs[0].ID != st.DeviceID {
		t.Errorf("the PC's devices: %+v", devs)
	}

	// The same QR again: refused by the PC, with the app's message.
	if code, out := do(t, "POST", api+"/unpair", "", nil); code != 200 {
		t.Fatalf("unpair: %d %v", code, out)
	}
	code, out = do(t, "POST", api+"/pair", "", map[string]string{"payload": payload, "name": "Pixel"})
	if code != 401 || out["error"] != errCodeUsed.Error() {
		t.Fatalf("a used code: %d %v", code, out)
	}
	payload = d.ctl("POST", "/control/pair/start", nil)["payload"].(string)
	if code, out := do(t, "POST", api+"/pair", "", map[string]string{"payload": payload, "name": "Pixel"}); code != 200 || out["seed"] != "" {
		t.Fatalf("pair again: %d %v", code, out)
	}
	st = h.state()

	// The AI route: the phone's token goes to the PC, never to the model.
	resp, err := http.Post(api+"/ai/v1/chat/completions", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	line, _ := bufio.NewReader(resp.Body).ReadString('\n')
	resp.Body.Close()
	if resp.StatusCode != 200 || line != "data: auth=\"\"\n" {
		t.Errorf("chat: %d %q", resp.StatusCode, line)
	}
	// The sync route: the PC knows the phone by the token in the path (no sync server in this test: 501).
	if code, out := do(t, "GET", base+"/v2/notify", "", nil); code != 501 {
		t.Errorf("sync: %d %v", code, out)
	}

	// A check: reachable; a month later the PC asks for a rotation and the helper rotates.
	if code, s := do(t, "POST", api+"/check", "", nil); code != 200 || s["reachable"] != true || s["error"] != "" {
		t.Fatalf("check: %d %v", code, s)
	}
	if h.state().Token != st.Token {
		t.Fatal("rotated before it was due")
	}
	d.advance(31 * 24 * time.Hour)
	if code, s := do(t, "POST", api+"/check", "", nil); code != 200 || s["reachable"] != true || s["error"] != "" {
		t.Fatalf("check with a rotation: %d %v", code, s)
	}
	next := h.state()
	if next.Token == st.Token || next.Private == st.Private {
		t.Fatal("no rotation")
	}
	if code, _ := do(t, "GET", base+"/v2/notify", "", nil); code != 501 { // 401 if the PC did not take the new token
		t.Errorf("sync with the new token: %d", code)
	}

	// Reset link address: the next check moves the phone.
	newOnion := strings.TrimSuffix(d.ctl("POST", "/control/reset-address", nil)["onion"].(string), ".onion")
	if code, s := do(t, "POST", api+"/check", "", nil); code != 200 || s["onion"] != newOnion+".onion" || s["reachable"] != true {
		t.Fatalf("check after a reset: %d %v, want %s", code, s, newOnion)
	}
	if h.state().Onion != newOnion || newOnion == st.Onion {
		t.Errorf("onion %s, want %s", h.state().Onion, newOnion)
	}

	// Removed on the PC: the check says so.
	d.ctl("DELETE", "/control/devices/"+next.DeviceID, nil)
	if _, s := do(t, "POST", api+"/check", "", nil); s["reachable"] != false || !strings.Contains(s["error"].(string), "no longer recognizes") {
		t.Errorf("check after removal: %v", s)
	}
}
