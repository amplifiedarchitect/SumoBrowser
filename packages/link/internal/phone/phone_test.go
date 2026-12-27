// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"sumo/link/internal/cdpwire"
	"sumo/link/internal/keys"
)

var (
	testOnion = strings.Repeat("a", 55) + "d"
	testSeed  = "abandon ability able about above absent absorb abstract absurd abuse access accident " +
		"account accuse achieve acid acoustic acquire across act action actor actress actual"
)

func testCode(t *testing.T, onion, seed string) string {
	t.Helper()
	kp, err := keys.NewX25519()
	if err != nil {
		t.Fatal(err)
	}
	q := url.Values{"v": {"1"}, "onion": {onion + ".onion"}, "bk": {kp.Private}, "bt": {keys.Token(32)}}
	p := "sumo-link://pair?" + q.Encode()
	if seed != "" { // as the browser adds it (encodeURIComponent: spaces as %20)
		p += "&seed=" + strings.ReplaceAll(url.QueryEscape(seed), "+", "%20")
	}
	return p
}

func TestParseCode(t *testing.T) {
	good := testCode(t, testOnion, testSeed)
	c, err := ParseCode(good)
	if err != nil || c.Onion != testOnion || c.Seed != testSeed || len(c.BT) != 64 || !keys.ValidPublic(c.BK) {
		t.Fatalf("good code: %+v %v", c, err)
	}
	if c, err := ParseCode(testCode(t, testOnion, "") + "&lan=192.168.1.2:4443&fp=ab"); err != nil || c.Seed != "" {
		t.Fatalf("code without a seed, with phase-2 fields: %+v %v", c, err)
	}
	if c, err := ParseCode(strings.Replace(good, testOnion, strings.ToUpper(testOnion), 1)); err != nil || c.Onion != testOnion {
		t.Fatalf("upper-case onion: %+v %v", c, err)
	}
	bad := map[string]string{
		"scheme":    strings.Replace(good, "sumo-link://", "https://", 1),
		"host":      strings.Replace(good, "://pair", "://other", 1),
		"version":   strings.Replace(good, "v=1", "v=2", 1),
		"onion":     strings.Replace(good, testOnion, "short", 1),
		"no key":    strings.Replace(good, "bk=", "xk=", 1),
		"no token":  strings.Replace(good, "bt=", "xt=", 1),
		"23 words":  strings.Replace(good, "abandon%20", "", 1),
		"not words": strings.Replace(good, "abandon", "ABANDON", 1),
		"empty":     "",
	}
	for name, p := range bad {
		if _, err := ParseCode(p); err == nil {
			t.Errorf("%s: accepted %q", name, p)
		}
	}
}

// savedPairing is a state.bin as Sumo 1.103.1 wrote it (locked with testKey). It is on people's phones: a Sumo that
// can't read it takes their pairing away with an update. Never replace it; a new format gets an import and its own.
const savedPairing = "sePh7pTZD/YPYV+EXOmgKqkgrnufqbH3nzjzt7+bIxSuUEbe4gQoT3y5x9L3Byo5jd67VunleKsr77YdDR32ga5sFIlN5VCx7EPfqB+Yx38NaLpc8JBuvm1KbkylFyiFkFQ8v4HstSoqWuCsr6zdsFM8gKsdVO8870HFkNGdQQ68sSRmOtFTnvT9hIY56o3Hrbfg7KKMbnGU5PuoR+p6q18OH6REQa30UPQHtR7suvSwtSFYlWbscdcUrH7LwUfVNuWxcptOJvv/9uY5W/uaSb7yHDjfML/45tMZ2tSxIXDu1FClfXS242KHYMdyEJBlN7BfW/lUJppi8T8tR7j4br0hbWNCMEGNFkbKdfpDaTHYB5wroSweLU7nbyx+XZ6OpDBJodI7XQUNo5eO3X7Uo3uR0/XO/mESyvR2mQK8qAQSakU9SLCAaw=="

// oldPairing is what Sumo kept before state.bin: plain JSON in state.json.
var oldPairing = `{
  "onion": "` + testOnion + `",
  "private": "A4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQ",
  "public": "A4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQ",
  "token": "0123456789abcdef0123456789abcdef",
  "device_id": "dev1",
  "paired": 1766300000,
  "last_ok": 1766300100
}`

func TestAnUpdateKeepsThePairing(t *testing.T) {
	sealed, err := base64.StdEncoding.DecodeString(savedPairing)
	if err != nil {
		t.Fatal(err)
	}
	for name, file := range map[string][]byte{"state.bin": sealed, "state.json": []byte(oldPairing)} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, name), file, 0o600); err != nil {
				t.Fatal(err)
			}
			for start := 1; start <= 2; start++ {
				h, err := New(Config{Dir: dir, Key: testKey, TorExe: "tor"})
				if err != nil {
					t.Fatal(err)
				}
				if h.st == nil || h.st.Onion != testOnion || h.st.DeviceID != "dev1" || h.st.Paired != 1766300000 {
					t.Fatalf("start %d: the pairing is gone: %+v", start, h.st)
				}
			}
			if _, err := os.Stat(filepath.Join(dir, "state.json")); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("the pairing is still there in plain text: %v", err)
			}
			raw, _ := os.ReadFile(filepath.Join(dir, "state.bin"))
			if len(raw) == 0 || bytes.Contains(raw, []byte(testOnion)) {
				t.Errorf("state.bin: %d bytes, sealed %v", len(raw), !bytes.Contains(raw, []byte(testOnion)))
			}
		})
	}
}

// A newer pairing wins over a leftover old file, and an old file without a pairing goes.
func TestAnOldFileNeverReplacesAPairing(t *testing.T) {
	dir := t.TempDir()
	seal, _ := newSeal(testKey)
	st, _ := parseState([]byte(oldPairing))
	st.DeviceID = "newer"
	if err := writeState(filepath.Join(dir, "state.bin"), seal, st); err != nil {
		t.Fatal(err)
	}
	old := filepath.Join(dir, "state.json")
	_ = os.WriteFile(old, []byte(oldPairing), 0o600)
	h, err := New(Config{Dir: dir, Key: testKey, TorExe: "tor"})
	if err != nil || h.st == nil || h.st.DeviceID != "newer" {
		t.Fatalf("%v %+v", err, h.st)
	}
	_ = os.Remove(h.statePath)
	_ = os.WriteFile(old, []byte("{}"), 0o600)
	if h, err = New(Config{Dir: dir, Key: testKey, TorExe: "tor"}); err != nil || h.st != nil {
		t.Fatalf("%v %+v", err, h.st)
	}
	if _, err := os.Stat(old); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the empty old file is still there: %v", err)
	}
}

// testKey is the key the app would hand over.
var testKey = bytes.Repeat([]byte{7}, 32)

// The saved pairing says nothing without the app's key, and no key means no start.
func TestStateNeedsTheKey(t *testing.T) {
	dir := t.TempDir()
	st := &State{Onion: testOnion, Private: keys.Token(16), Token: keys.Token(16), DeviceID: "dev1"}
	seal, _ := newSeal(testKey)
	path := filepath.Join(dir, "state.bin")
	if err := writeState(path, seal, st); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	for _, s := range []string{st.Onion, st.Private, st.Token, st.DeviceID, "onion"} {
		if bytes.Contains(raw, []byte(s)) {
			t.Errorf("state.bin shows %q", s)
		}
	}
	other, _ := newSeal(bytes.Repeat([]byte{8}, 32))
	if got, err := loadState(path, other); got != nil || err == nil {
		t.Errorf("another key read it: %v %v", got, err)
	}
	raw[len(raw)-1] ^= 1
	_ = os.WriteFile(path, raw, 0o600)
	if got, err := loadState(path, seal); got != nil || err == nil {
		t.Errorf("a changed file was read: %v %v", got, err)
	}
	if _, err := New(Config{Dir: dir, TorExe: "tor"}); err == nil {
		t.Error("started without a key")
	}
}

// newHelper makes a helper whose "tor" connects straight to pc (no tor runs), served by an httptest
// server on its own port (the Host check).
func newHelper(t *testing.T, dir, pc string) (*Helper, string) {
	t.Helper()
	h, err := New(Config{Dir: dir, Key: testKey, TorExe: "/nonexistent/tor"})
	if err != nil {
		t.Fatal(err)
	}
	h.torOn, h.socks, h.progress = true, "test", 100
	h.dial = func(ctx context.Context, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "tcp", pc)
	}
	srv := httptest.NewUnstartedServer(h)
	h.port = srv.Listener.Addr().(*net.TCPAddr).Port
	srv.Start()
	t.Cleanup(func() { srv.Close(); h.Quit() })
	return h, srv.URL
}

func do(t *testing.T, method, u, host string, body any) (int, map[string]any) {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = strings.NewReader(string(b))
	}
	req, _ := http.NewRequest(method, u, rd)
	if host != "" {
		req.Host = host
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func TestSecretFile(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "sumo_link")
	h, err := New(Config{Dir: dir, Key: testKey, TorExe: "tor"})
	if err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "secret"))
	if string(b) != h.secret || len(b) != 64 || !isHex(string(b)) {
		t.Fatalf("secret file %q", b)
	}
	for p, want := range map[string]os.FileMode{dir: 0o700, filepath.Join(dir, "secret"): 0o600} {
		if fi, err := os.Stat(p); err != nil || fi.Mode().Perm() != want {
			t.Errorf("%s: %v %v, want %v", p, fi.Mode().Perm(), err, want)
		}
	}
	again, _ := New(Config{Dir: dir, Key: testKey, TorExe: "tor"})
	if again.secret != h.secret {
		t.Error("the secret changed at the second start")
	}
}

func TestSecretAndHost(t *testing.T) {
	h, base := newHelper(t, t.TempDir(), "127.0.0.1:1")
	port := strings.TrimPrefix(base, "http://127.0.0.1:")
	ok := base + "/link/" + h.secret + "/status"
	cases := []struct {
		name, method, url, host string
		want                    int
	}{
		{"status", "GET", ok, "", 200},
		{"localhost", "GET", ok, "localhost:" + port, 200},
		{"rebinding host", "GET", ok, "evil.example:" + port, 403},
		{"other port", "GET", ok, "127.0.0.1:1", 403},
		{"no port", "GET", ok, "127.0.0.1", 403},
		{"sync, rebinding host", "GET", base + "/v2/command/", "evil.example:" + port, 403},
		{"wrong secret", "GET", base + "/link/" + strings.Repeat("0", 64) + "/status", "", 404},
		{"secret prefix", "GET", base + "/link/" + h.secret[:63] + "/status", "", 404},
		{"secret plus", "GET", base + "/link/" + h.secret + "0/status", "", 404},
		{"no secret", "GET", base + "/link/status", "", 404},
		{"wrong secret, ai", "POST", base + "/link/x/ai/v1/chat/completions", "", 404},
		{"wrong secret, quit", "POST", base + "/link/x/quit", "", 404},
		{"unknown route", "GET", base + "/link/" + h.secret + "/nothing", "", 404},
		{"root", "GET", base + "/", "", 404},
		{"wrong method", "POST", ok, "", 405},
		{"dot segment", "GET", base + "/v2/%2e%2e/link/" + h.secret + "/status", "", 400},
	}
	for _, c := range cases {
		if code, _ := do(t, c.method, c.url, c.host, nil); code != c.want {
			t.Errorf("%s: %d, want %d", c.name, code, c.want)
		}
	}
}

func TestNotPaired(t *testing.T) {
	h, base := newHelper(t, t.TempDir(), "127.0.0.1:1")
	link := base + "/link/" + h.secret
	if code, st := do(t, "GET", link+"/status", "", nil); code != 200 || st["paired"] != false {
		t.Errorf("status: %d %v", code, st)
	}
	for _, u := range []string{base + "/v2/command/", link + "/ai/v1/models"} {
		if code, out := do(t, "GET", u, "", nil); code != 503 || out["error"] != "not paired" {
			t.Errorf("%s: %d %v", u, code, out)
		}
	}
	if code, _ := do(t, "POST", link+"/check", "", nil); code != 409 {
		t.Errorf("check: %d", code)
	}
	if code, out := do(t, "POST", link+"/pair", "", map[string]string{"payload": "https://example.com"}); code != 400 {
		t.Errorf("pair with a bad code: %d %v", code, out)
	}
}

// pairedHelper is a helper with a saved pairing (the PC is pc).
func pairedHelper(t *testing.T, pc string) (*Helper, string, *State) {
	t.Helper()
	dir := t.TempDir()
	kp, _ := keys.NewX25519()
	st := &State{Onion: testOnion, Private: kp.Private, Public: kp.Public, Token: keys.Token(16), DeviceID: "dev1", Paired: 1}
	seal, _ := newSeal(testKey)
	if err := writeState(filepath.Join(dir, "state.bin"), seal, st); err != nil {
		t.Fatal(err)
	}
	h, base := newHelper(t, dir, pc)
	if h.state() == nil {
		t.Fatal("state.bin not loaded")
	}
	return h, base, st
}

func TestProxyPaths(t *testing.T) {
	type seen struct{ method, path, query, auth, cookie, host string }
	got := make(chan seen, 1)
	pc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- seen{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Get("Authorization"), r.Header.Get("Cookie"), r.Host}
		_, _ = io.WriteString(w, "{}")
	}))
	defer pc.Close()
	h, base, st := pairedHelper(t, pc.Listener.Addr().String())
	onion := testOnion + ".onion"
	cases := []struct {
		name, method, path string
		want               seen
	}{
		{"sync command", "POST", "/v2/command/?client=Chrome&client_id=x",
			seen{"POST", "/s/" + st.Token + "/v2/command/", "client=Chrome&client_id=x", "Bearer sync-token", "", onion}},
		{"sync notify", "GET", "/v2/notify?guid=g&wait=50",
			seen{"GET", "/s/" + st.Token + "/v2/notify", "guid=g&wait=50", "Bearer sync-token", "", onion}},
		{"ai", "POST", "/link/" + h.secret + "/ai/v1/chat/completions",
			seen{"POST", "/ai/v1/chat/completions", "", "Bearer " + st.Token, "", onion}},
		{"assistant", "POST", "/link/" + h.secret + "/agent/chat",
			seen{"POST", "/agent/chat", "", "Bearer " + st.Token, "", onion}},
	}
	for _, c := range cases {
		req, _ := http.NewRequest(c.method, base+c.path, strings.NewReader("{}"))
		req.Header.Set("Authorization", "Bearer sync-token")
		req.Header.Set("Cookie", "a=b")
		resp, err := http.DefaultClient.Do(req)
		if err != nil || resp.StatusCode != 200 {
			t.Fatalf("%s: %v %v", c.name, resp, err)
		}
		resp.Body.Close()
		if s := <-got; s != c.want {
			t.Errorf("%s: the PC saw %+v\nwant %+v", c.name, s, c.want)
		}
	}
	// Tor not ready: 503, nothing sent.
	h.mu.Lock()
	h.progress = 40
	h.mu.Unlock()
	if code, out := do(t, "GET", base+"/v2/notify", "", nil); code != 503 || out["error"] != "Tor is still connecting" {
		t.Errorf("tor at 40%%: %d %v", code, out)
	}
}

func TestProxyStreams(t *testing.T) {
	next := make(chan struct{})
	pc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: one\n\n")
		w.(http.Flusher).Flush()
		<-next // the second event only after the client has read the first
		fmt.Fprint(w, "data: two\n\n")
	}))
	defer pc.Close()
	h, base, _ := pairedHelper(t, pc.Listener.Addr().String())
	resp, err := http.Post(base+"/link/"+h.secret+"/ai/v1/chat/completions", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	sc := bufio.NewScanner(resp.Body)
	done := make(chan string, 1)
	go func() {
		for sc.Scan() {
			if sc.Text() != "" {
				done <- sc.Text()
				return
			}
		}
		done <- "EOF"
	}()
	select {
	case first := <-done:
		if first != "data: one" {
			t.Fatalf("first event %q", first)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the first event was held back: the proxy buffers")
	}
	close(next)
}

func TestUnpair(t *testing.T) {
	h, base, _ := pairedHelper(t, "127.0.0.1:1")
	link := base + "/link/" + h.secret
	if code, st := do(t, "GET", link+"/status", "", nil); code != 200 || st["paired"] != true || st["device_id"] != "dev1" ||
		st["onion"] != testOnion+".onion" {
		t.Fatalf("status: %d %v", code, st)
	}
	// Refused at once, also while a check holds the operation lock.
	h.opMu.Lock()
	quick := &http.Client{Timeout: 2 * time.Second}
	resp, err := quick.Post(link+"/pair", "application/json", strings.NewReader(`{"payload":"`+testCode(t, testOnion, "")+`"}`))
	h.opMu.Unlock()
	if err != nil || resp.StatusCode != 409 {
		t.Errorf("a second pairing while paired and busy: %v %v", resp, err)
	} else {
		resp.Body.Close()
	}
	if code, _ := do(t, "POST", link+"/unpair", "", nil); code != 200 {
		t.Fatalf("unpair: %d", code)
	}
	if _, err := os.Stat(h.statePath); !os.IsNotExist(err) {
		t.Errorf("state.bin still there: %v", err)
	}
	if _, st := do(t, "GET", link+"/status", "", nil); st["paired"] != false {
		t.Errorf("status after unpair: %v", st)
	}
	if code, _ := do(t, "GET", base+"/v2/notify", "", nil); code != 503 {
		t.Errorf("sync after unpair: %d", code)
	}
}

func TestUnpairDoesNotWaitForChecksOfAPCThatIsGone(t *testing.T) {
	h, _, _ := pairedHelper(t, "")
	for range 3 {
		go func() { _ = h.runCheck(context.Background()) }()
	}
	time.Sleep(50 * time.Millisecond) // one check runs, the others wait for their turn
	done := make(chan error, 1)
	go func() { done <- h.Unpair() }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("still waiting for a check")
	}
}

func TestQuit(t *testing.T) {
	h, base := newHelper(t, t.TempDir(), "127.0.0.1:1")
	if code, _ := do(t, "POST", base+"/link/"+h.secret+"/quit", "", nil); code != 200 {
		t.Fatalf("quit: %d", code)
	}
	select {
	case <-h.ctx.Done():
	case <-time.After(time.Second):
		t.Fatal("quit did not end the helper")
	}
}

func TestBrowserBridgeJoinsThePCToTheBrowser(t *testing.T) {
	got := make(chan string, 1)
	var handed bool
	var mu sync.Mutex
	mux := http.NewServeMux()
	mux.HandleFunc("GET /link/cdp/next", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		first := !handed
		handed = true
		mu.Unlock()
		if !first {
			time.Sleep(100 * time.Millisecond)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_, _ = io.WriteString(w, `{"stream":"s1"}`)
	})
	mux.HandleFunc("GET /link/cdp/stream/{id}", func(w http.ResponseWriter, r *http.Request) {
		if r.PathValue("id") != "s1" || r.Header.Get("Upgrade") != "sumo-cdp" || !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			http.Error(w, "bad stream request", 400)
			return
		}
		conn, buf, err := w.(http.Hijacker).Hijack()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: sumo-cdp\r\n\r\n")
		_, _ = io.WriteString(conn, "GET /json/version\n")
		line, _ := buf.ReadString('\n')
		got <- line
	})
	pc := httptest.NewServer(mux)
	defer pc.Close()
	h, base, _ := pairedHelper(t, pc.Listener.Addr().String())
	// The "browser": answers the PC's line.
	h.browser.dial = func(context.Context) (net.Conn, error) {
		a, b := net.Pipe()
		go func() {
			line, _ := bufio.NewReader(b).ReadString('\n')
			_, _ = io.WriteString(b, "browser saw: "+line)
		}()
		return a, nil
	}
	if code, _ := do(t, "POST", base+"/link/"+h.secret+"/browser", "", nil); code != 200 {
		t.Fatalf("browser: %d", code)
	}
	select {
	case line := <-got:
		if line != "browser saw: GET /json/version\n" {
			t.Fatalf("the PC got %q", line)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no stream reached the browser")
	}
}

func TestBrowserBridgeNeedsAPairing(t *testing.T) {
	h, base := newHelper(t, t.TempDir(), "127.0.0.1:1")
	if code, _ := do(t, "POST", base+"/link/"+h.secret+"/browser", "", nil); code != 503 {
		t.Fatalf("unpaired: %d", code)
	}
	if code, _ := do(t, "POST", base+"/link/wrong/browser", "", nil); code != 404 {
		t.Fatalf("wrong secret: %d", code)
	}
}

// The helper asks for a packed stream; with a PC that packs it, what the
// browser says reaches the PC deflated, and the PC's bytes reach the browser.
func TestBrowserBridgePacksTheStreamWithAPCThatKnowsHow(t *testing.T) {
	got := make(chan string, 1)
	var handed bool
	var mu sync.Mutex
	mux := http.NewServeMux()
	mux.HandleFunc("GET /link/cdp/next", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		first := !handed
		handed = true
		mu.Unlock()
		if !first {
			time.Sleep(100 * time.Millisecond)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_, _ = io.WriteString(w, `{"stream":"s1"}`)
	})
	mux.HandleFunc("GET /link/cdp/stream/{id}", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(cdpwire.EncodingHeader) != cdpwire.Deflate {
			http.Error(w, "the helper did not ask for a packed stream", 400)
			return
		}
		conn, buf, err := w.(http.Hijacker).Hijack()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: sumo-cdp\r\n"+
			cdpwire.EncodingHeader+": "+cdpwire.Deflate+"\r\n\r\n")
		packed := cdpwire.Deflated(struct {
			io.Reader
			io.Writer
			io.Closer
		}{buf, conn, conn})
		_, _ = io.WriteString(packed, "GET /json/version\n")
		line, _ := bufio.NewReader(packed).ReadString('\n')
		got <- line
	})
	pc := httptest.NewServer(mux)
	defer pc.Close()
	h, base, _ := pairedHelper(t, pc.Listener.Addr().String())
	h.browser.dial = func(context.Context) (net.Conn, error) {
		a, b := net.Pipe()
		go func() {
			line, _ := bufio.NewReader(b).ReadString('\n')
			_, _ = io.WriteString(b, "browser saw: "+line)
		}()
		return a, nil
	}
	if code, _ := do(t, "POST", base+"/link/"+h.secret+"/browser", "", nil); code != 200 {
		t.Fatalf("browser: %d", code)
	}
	select {
	case line := <-got:
		if line != "browser saw: GET /json/version\n" {
			t.Fatalf("the PC got %q", line)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no stream reached the browser")
	}
}

// N2: http://<token>.localhost:<port>/ is the PC folder's files, and nothing else of the link.
func TestFolderFilesHaveTheirOwnAddress(t *testing.T) {
	type seen struct{ method, path, auth, files string }
	got := make(chan seen, 1)
	pc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- seen{r.Method, r.URL.Path, r.Header.Get("Authorization"), r.Header.Get("X-Sumo-Phone-Files")}
		_, _ = io.WriteString(w, "<html>")
	}))
	defer pc.Close()
	h, base, st := pairedHelper(t, pc.Listener.Addr().String())
	token := "0123456789abcdef0123456789abcdef"
	port := strconv.Itoa(h.port)
	ask := func(method, host, path string) int {
		req, _ := http.NewRequest(method, base+path, nil)
		req.Host = host
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	if code := ask("GET", token+".localhost:"+port, "/my%20game/index.html"); code != 200 {
		t.Fatalf("a file: %d", code)
	}
	want := seen{"GET", "/agent/phone-files/" + token + "/my game/index.html", "Bearer " + st.Token, port}
	if s := <-got; s != want {
		t.Errorf("the PC saw %+v\nwant %+v", s, want)
	}
	// Its page can't reach the link's own routes, sync's, or write anything.
	if code := ask("GET", token+".localhost:"+port, "/link/"+h.secret+"/status"); code == 200 {
		if s := <-got; s.path != "/agent/phone-files/"+token+"/link/"+h.secret+"/status" {
			t.Errorf("a file page reached %q", s.path)
		}
	}
	for _, c := range []struct {
		method, host string
		code         int
	}{
		{"POST", token + ".localhost:" + port, 405},
		{"GET", "short.localhost:" + port, 403},
		{"GET", token + ".evil.com:" + port, 403},
		{"GET", token + ".localhost:1", 403},
	} {
		if code := ask(c.method, c.host, "/x"); code != c.code {
			t.Errorf("%s %s: %d, want %d", c.method, c.host, code, c.code)
		}
	}
}

func TestTheLogNeverHoldsASecret(t *testing.T) {
	h, base, st := pairedHelper(t, "127.0.0.1:1")
	h.dial = func(context.Context, string) (net.Conn, error) { return nil, errors.New("no PC") }
	var logged bytes.Buffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	for _, u := range []string{base + "/link/" + h.secret + "/agent/chat", base + "/link/" + h.secret + "/ai/v1/models", base + "/v2/command/"} {
		if code, _ := do(t, "GET", u, "", nil); code != 502 {
			t.Fatalf("%s: %d, want 502", strings.Replace(u, h.secret, "<secret>", 1), code)
		}
	}
	if !strings.Contains(logged.String(), "/agent/chat") {
		t.Fatalf("the failed call is not in the log: %q", logged.String())
	}
	for name, secret := range map[string]string{"the listener's secret": h.secret, "the phone's token": st.Token} {
		if strings.Contains(logged.String(), secret) {
			t.Errorf("the log holds %s", name)
		}
	}
}

// A computer linked to another one runs this helper with NoBrowser: it lends no browser, and its
// AI door (ServeAI) opens only the model's /ai/v1/ paths under the secret.
func TestLinkedComputerLendsNoBrowserAndOpensOnlyTheModel(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "sumo_link")
	h, err := New(Config{Dir: dir, Key: testKey, TorExe: "/nonexistent/tor", NoBrowser: true})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(h.Quit)
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	h.port = srv.Listener.Addr().(*net.TCPAddr).Port
	if code, _ := do(t, "POST", srv.URL+"/link/"+h.secret+"/browser", "", nil); code != http.StatusForbidden {
		t.Errorf("browser on a linked computer: %d, want 403", code)
	}
	ai := httptest.NewServer(http.HandlerFunc(h.ServeAI))
	t.Cleanup(ai.Close)
	for _, p := range []string{
		"/link/" + h.secret + "/browser",
		"/link/" + h.secret + "/ai/v1/../../pair",
		"/link/wrong-secret/ai/v1/models",
		"/ai/v1/models",
	} {
		req, _ := http.NewRequest("GET", ai.URL, nil)
		req.URL.Opaque = p // sent as written, dot segments too
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusNotFound {
			t.Errorf("ServeAI %s: %d, want 404", p, resp.StatusCode)
		}
	}
}
