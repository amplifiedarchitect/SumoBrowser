// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"sumo/link/internal/cdpwire"
)

const convID = "00000000-0000-4000-8000-000000000016"

func TestAgentRoutesAllowOnlyChatsAndHistory(t *testing.T) {
	allowed := []struct{ method, path string }{
		{"POST", "/chat"},
		{"GET", "/chat/" + convID + "/state"},
		{"GET", "/chat/" + convID + "/stream"},
		{"GET", "/chat/" + convID + "/consent"},
		{"POST", "/chat/" + convID + "/consent/c1"},
		{"POST", "/chat/" + convID + "/stop"},
		{"GET", "/conversations"},
		{"GET", "/conversations/" + convID},
		{"DELETE", "/conversations/" + convID},
		// Scheduled tasks: read, propose, delete, tick a finished run.
		{"GET", "/schedules/inbox"},
		{"POST", "/schedules/proposals"},
		{"DELETE", "/schedules/tasks/" + convID},
		{"POST", "/schedules/runs/" + convID + "/answer"},
		// A file of the PC's folder, by that folder's token.
		{"GET", "/phone-files/0123456789abcdef0123456789abcdef/game/index.html"},
		{"HEAD", "/phone-files/0123456789abcdef0123456789abcdef/a.mp3"},
	}
	for _, a := range allowed {
		if !agentRoute(a.method, a.path) {
			t.Errorf("refused %s %s", a.method, a.path)
		}
	}
	refused := []struct{ method, path string }{
		{"GET", "/phone-files/short/index.html"},
		{"POST", "/phone-files/0123456789abcdef0123456789abcdef/x"},
		{"GET", "/phone-folder"},
		{"GET", "/chat"},
		{"GET", "/providers"},
		{"POST", "/llama/models"},
		{"GET", "/chat/panels"},
		{"DELETE", "/chat/" + convID},
		{"POST", "/chat/" + convID + "/consent-mode"},
		{"POST", "/conversations"},
		{"PUT", "/conversations/" + convID},
		{"GET", "/conversations/../providers"},
		{"GET", "/chat/not-a-uuid/state"},
		{"GET", "/system/shutdown"},
		// Only the PC confirms a phone's task or sets notifications.
		{"GET", "/schedules/proposals"},
		{"POST", "/schedules/proposals/" + convID + "/decide"},
		{"PUT", "/schedules/notify/job-1"},
		{"GET", "/schedules/tasks/" + convID},
		{"PUT", "/schedules/tasks/" + convID},
		{"DELETE", "/schedules/tasks"},
		{"DELETE", "/schedules/tasks/not-a-uuid"},
		{"DELETE", "/schedules/runs/" + convID},
		{"POST", "/schedules/runs/not-a-uuid/answer"},
		{"POST", "/scheduled-jobs"},
	}
	for _, r := range refused {
		if agentRoute(r.method, r.path) {
			t.Errorf("allowed %s %s", r.method, r.path)
		}
	}
}

// pairedPhone pairs one phone and returns its token and device id.
func pairedPhone(t *testing.T, h *harness) (token, deviceID string) {
	t.Helper()
	_, bt := h.pairStart()
	p := newPhone(t)
	if code, out := h.pair(bt, p); code != 200 {
		t.Fatalf("pair: %d %v", code, out)
	}
	return p.token, h.s.st.Devices[0].ID
}

// testLaunchKey stands for the key Sumo's agent server takes on every request.
var testLaunchKey = strings.Repeat("5a", 32)

// giveLaunchKey is the desktop giving the link its agent server's launch key.
func (h *harness) giveLaunchKey() {
	h.s.mu.Lock()
	h.s.launchKey = testLaunchKey
	h.s.mu.Unlock()
}

// provingAgent is a fake agent server that holds the link's key, as the real
// one does once the desktop gives it (routes/sumo-link.ts): like the real one
// it refuses a request without its launch key, answers the link's proof, and
// passes every other request to next.
func provingAgent(t *testing.T, h *harness, next http.HandlerFunc) *httptest.Server {
	t.Helper()
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == agentProofPath {
			want := LaunchKeyProof(testLaunchKey, r.URL.Query().Get("nonce"))
			if r.Header.Get(launchKeyHeader) != "" || r.Header.Get(launchKeyProofHeader) != want {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, port, _ := net.SplitHostPort(srv.Listener.Addr().String())
			h.s.mu.Lock()
			key := h.s.agentKey
			h.s.mu.Unlock()
			writeJSON(w, 200, map[string]string{"proof": AgentProof(key, r.URL.Query().Get("nonce"), port)})
			return
		}
		if r.Header.Get(launchKeyHeader) != testLaunchKey {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		next(w, r)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestAgentProxySetsWhoAsksAndDropsThePhonesHeaders(t *testing.T) {
	h := newHarness(t)
	var got *http.Request
	agent := provingAgent(t, h, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Clone(r.Context())
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "data: {\"type\":\"text-delta\"}\n\n")
	}))
	token, dev := pairedPhone(t, h)

	if code, _ := h.do(h.phone.URL, "POST", "/agent/chat", token, map[string]any{}); code != 503 {
		t.Fatalf("no agent target: %d", code)
	}
	if code, _ := h.ctlDo("POST", "/control/agent-target", map[string]string{"url": "http://example.com", "key": testLaunchKey}); code != 400 {
		t.Fatalf("a remote agent target was accepted: %d", code)
	}
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": agent.URL, "key": testLaunchKey})
	h.ctlDo("POST", "/control/ai-target", map[string]string{"url": "http://127.0.0.1:8090/v1"})

	req, _ := http.NewRequest("POST", h.phone.URL+"/agent/chat", strings.NewReader(`{"message":"open youtube"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Cookie", "a=b")
	req.Header.Set("X-Sumo-Phone-Cdp", "1")           // the phone may not choose the port
	req.Header.Set("X-Sumo-Internal-Lease", "stolen") // nor speak as the agent's own tools
	req.Header.Set("X-Sumo-Phone-Device", "other")    // nor say it is another phone
	req.Header.Set("X-Sumo-Phone-Files", "47830")     // its own port for the folder's files (N2)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 200 || !strings.Contains(string(body), "text-delta") {
		t.Fatalf("proxy: %d %q", resp.StatusCode, body)
	}
	port, _ := strconv.Atoi(got.Header.Get(phoneCDPHeader))
	switch {
	case got.URL.Path != "/chat":
		t.Errorf("path %q", got.URL.Path)
	case got.Header.Get(phoneFilesHeader) != "47830":
		t.Errorf("the files port was %q", got.Header.Get(phoneFilesHeader))
	case got.Header.Get("Authorization") != "" || got.Header.Get("Cookie") != "":
		t.Errorf("the phone's token or cookie reached the agent")
	case got.Header.Get("X-Sumo-Internal-Lease") != "":
		t.Errorf("a phone header reached the agent")
	case port <= 1:
		t.Errorf("phone CDP port %q", got.Header.Get(phoneCDPHeader))
	case got.Header.Get(phoneDeviceHeader) != dev:
		t.Errorf("phone device %q, want %q", got.Header.Get(phoneDeviceHeader), dev)
	case got.Header.Get(phoneModelHeader) != "http://127.0.0.1:8090/v1":
		t.Errorf("model %q", got.Header.Get(phoneModelHeader))
	case got.Header.Get("Origin") != sumoAppOrigin:
		t.Errorf("origin %q", got.Header.Get("Origin"))
	case !strings.HasPrefix(got.Host, "127.0.0.1:"):
		t.Errorf("host %q", got.Host)
	}

	if code, _ := h.do(h.phone.URL, "GET", "/agent/providers", token, nil); code != 404 {
		t.Errorf("a settings route went through: %d", code)
	}
	if code, _ := h.do(h.phone.URL, "POST", "/agent/chat", "nope", map[string]any{}); code != 401 {
		t.Errorf("an unpaired phone reached the agent: %d", code)
	}
}

// fakePhoneBrowser plays the phone helper: it waits on /link/cdp/next and joins
// each stream to an echo server standing in for the browser's DevTools socket.
func fakePhoneBrowser(t *testing.T, base, token string, stop <-chan struct{}) {
	t.Helper()
	go func() {
		for {
			select {
			case <-stop:
				return
			default:
			}
			req, _ := http.NewRequest("GET", base+"/link/cdp/next", nil)
			req.Header.Set("Authorization", "Bearer "+token)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				return
			}
			var next struct{ Stream string }
			if resp.StatusCode == 200 {
				_ = json.NewDecoder(resp.Body).Decode(&next)
			}
			resp.Body.Close()
			if next.Stream != "" {
				go joinStream(base, token, next.Stream)
			}
		}
	}()
}

func joinStream(base, token, id string) {
	conn, err := net.Dial("tcp", strings.TrimPrefix(base, "http://"))
	if err != nil {
		return
	}
	defer conn.Close()
	fmt.Fprintf(conn, "GET /link/cdp/stream/%s HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer %s\r\nConnection: Upgrade\r\nUpgrade: %s\r\n\r\n", id, token, cdpUpgrade)
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, nil)
	if err != nil || resp.StatusCode != http.StatusSwitchingProtocols {
		return
	}
	// The "browser": answers each line with "echo: <line>".
	for {
		line, err := br.ReadString('\n')
		if err != nil {
			return
		}
		fmt.Fprintf(conn, "echo: %s", line)
	}
}

func TestCDPStreamsReachThePhoneBrowser(t *testing.T) {
	old := cdpNextWait
	cdpNextWait = 300 * time.Millisecond
	// Restored after the harness's servers close (cleanups run last first).
	t.Cleanup(func() { cdpNextWait = old })
	h := newHarness(t)
	token, dev := pairedPhone(t, h)
	stop := make(chan struct{})
	defer close(stop)
	h.giveLaunchKey()
	hub, err := h.s.cdpHub(dev)
	if err != nil {
		t.Fatal(err)
	}
	fakePhoneBrowser(t, h.phone.URL, token, stop)

	// Two connections at once (the agent's /json/version and its websocket).
	for i := 0; i < 2; i++ {
		c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(hub.port), time.Second)
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close()
		_ = c.SetDeadline(time.Now().Add(5 * time.Second))
		// The first request names the phone; its bytes reach the phone as sent.
		fmt.Fprintf(c, "GET /json/version HTTP/1.1\r\nHost: x\r\nX-Sumo-Phone-Device: %s\r\nX-Sumo-Key: "+testLaunchKey+"\r\n\r\nhello %d\n", dev, i)
		br := bufio.NewReader(c)
		var lines []string
		for len(lines) < 6 {
			line, err := br.ReadString('\n')
			if err != nil {
				t.Fatalf("stream %d: %q %v", i, lines, err)
			}
			lines = append(lines, line)
		}
		want := []string{"echo: GET /json/version HTTP/1.1\r\n", "echo: Host: x\r\n",
			"echo: X-Sumo-Phone-Device: " + dev + "\r\n", "echo: X-Sumo-Key: " + testLaunchKey + "\r\n", "echo: \r\n",
			fmt.Sprintf("echo: hello %d\n", i)}
		if strings.Join(lines, "|") != strings.Join(want, "|") {
			t.Fatalf("stream %d: %q", i, lines)
		}
	}
}

// A port is found by number, and a closed one's number can come back for
// another phone: a connection naming another phone, or none, never reaches it.
func TestCDPPortAdmitsOnlyItsOwnPhone(t *testing.T) {
	old := cdpNextWait
	cdpNextWait = 300 * time.Millisecond
	t.Cleanup(func() { cdpNextWait = old })
	h := newHarness(t)
	token, dev := pairedPhone(t, h)
	stop := make(chan struct{})
	defer close(stop)
	h.giveLaunchKey()
	hub, err := h.s.cdpHub(dev)
	if err != nil {
		t.Fatal(err)
	}
	fakePhoneBrowser(t, h.phone.URL, token, stop)
	for _, ask := range []string{
		"GET /json/version HTTP/1.1\r\nHost: x\r\nX-Sumo-Phone-Device: 1876cff039438de3\r\n\r\n",
		"GET /json/version HTTP/1.1\r\nHost: x\r\n\r\n",
		"hello\n\n",
	} {
		c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(hub.port), time.Second)
		if err != nil {
			t.Fatal(err)
		}
		_ = c.SetDeadline(time.Now().Add(5 * time.Second))
		_, _ = io.WriteString(c, ask)
		line, _ := bufio.NewReader(c).ReadString('\n')
		c.Close()
		if !strings.HasPrefix(line, "HTTP/1.1 403") {
			t.Errorf("%q: %q", ask, line)
		}
	}
}

func TestCDPStreamNeedsThePairedPhoneAndALiveID(t *testing.T) {
	h := newHarness(t)
	token, dev := pairedPhone(t, h)
	if _, err := h.s.cdpHub(dev); err != nil {
		t.Fatal(err)
	}
	if code, _ := h.do(h.phone.URL, "GET", "/link/cdp/next", "nope", nil); code != 401 {
		t.Errorf("unpaired poll: %d", code)
	}
	req, _ := http.NewRequest("GET", h.phone.URL+"/link/cdp/stream/deadbeef", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Upgrade", cdpUpgrade)
	req.Header.Set("Connection", "Upgrade")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Errorf("unknown stream: %d", resp.StatusCode)
	}
}

func TestCDPPortClosesWithoutThePhone(t *testing.T) {
	old := cdpStreamWait
	cdpStreamWait = 200 * time.Millisecond
	// Restored after the harness's servers close (cleanups run last first).
	t.Cleanup(func() { cdpStreamWait = old })
	h := newHarness(t)
	_, dev := pairedPhone(t, h)
	h.giveLaunchKey()
	hub, _ := h.s.cdpHub(dev)
	c, err := net.Dial("tcp", "127.0.0.1:"+strconv.Itoa(hub.port))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	fmt.Fprintf(c, "GET /json/version HTTP/1.1\r\nHost: x\r\nX-Sumo-Phone-Device: %s\r\nX-Sumo-Key: "+testLaunchKey+"\r\n\r\n", dev)
	_ = c.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, err := c.Read(make([]byte, 1)); err == nil {
		t.Fatal("a connection with no phone stayed open")
	}
	// Removing the phone closes its port.
	h.ctlDo("DELETE", "/control/devices/"+dev, nil)
	if _, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(hub.port), time.Second); err == nil {
		t.Fatal("a removed phone's port still answers")
	}
}

// The agent server takes no request without its launch key: the link sends the one the desktop gave with the agent
// target, on the proof and on every phone request, and never keeps it on disk.
func TestTheLinkSendsTheAgentServersLaunchKey(t *testing.T) {
	h := newHarness(t)
	var got *http.Request
	agent := provingAgent(t, h, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Clone(r.Context())
		_, _ = io.WriteString(w, "{}")
	}))
	token, _ := pairedPhone(t, h)
	if code, _ := h.ctlDo("POST", "/control/agent-target", map[string]string{"url": agent.URL, "key": "not-hex"}); code != 400 {
		t.Fatalf("a malformed key: %d, want 400", code)
	}
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": agent.URL, "key": testLaunchKey})
	req, _ := http.NewRequest("GET", h.phone.URL+"/agent/conversations", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set(launchKeyHeader, "phone-sent") // a phone's own header never speaks for the PC
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 || got == nil || got.Header.Get(launchKeyHeader) != testLaunchKey {
		t.Fatalf("phone request: %d, key reached the server: %v", resp.StatusCode, got != nil)
	}
	if _, st := h.ctlDo("GET", "/control/status", nil); st["agent_proven"] != true {
		t.Fatalf("status: %v", st)
	}
	b, _ := os.ReadFile(filepath.Join(h.s.cfg.DataDir, "state.json"))
	if strings.Contains(string(b), testLaunchKey) {
		t.Fatal("the launch key was written to disk")
	}
	// Turning phone chats off forgets it.
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": ""})
	if h.s.currentLaunchKey() != "" {
		t.Fatal("the launch key outlived the agent target")
	}
}

// A phone's CDP port admits only the agent server: its phone's id is not
// enough without the launch key.
func TestCDPPortAdmitsOnlyTheAgentServer(t *testing.T) {
	h := newHarness(t)
	_, dev := pairedPhone(t, h)
	h.s.mu.Lock()
	h.s.launchKey = testLaunchKey
	h.s.mu.Unlock()
	h.giveLaunchKey()
	hub, err := h.s.cdpHub(dev)
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"", "X-Sumo-Key: " + strings.Repeat("00", 32) + "\r\n"} {
		c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(hub.port), time.Second)
		if err != nil {
			t.Fatal(err)
		}
		_ = c.SetDeadline(time.Now().Add(5 * time.Second))
		fmt.Fprintf(c, "GET /json/version HTTP/1.1\r\nHost: x\r\nX-Sumo-Phone-Device: %s\r\n%s\r\n", dev, key)
		line, _ := bufio.NewReader(c).ReadString('\n')
		c.Close()
		if !strings.Contains(line, "403") {
			t.Fatalf("key %q: %q, want 403", key, line)
		}
	}
}

// A phone that asks for a packed stream gets one: the answer says so, and
// both directions carry the same bytes as before, deflated on the way.
func TestCDPStreamIsPackedForAPhoneThatAsks(t *testing.T) {
	h := newHarness(t)
	token, dev := pairedPhone(t, h)
	h.giveLaunchKey()
	hub, err := h.s.cdpHub(dev)
	if err != nil {
		t.Fatal(err)
	}
	local, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(hub.port), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer local.Close()
	_ = local.SetDeadline(time.Now().Add(5 * time.Second))
	request := "GET /json/version HTTP/1.1\r\nHost: x\r\nX-Sumo-Phone-Device: " + dev + "\r\nX-Sumo-Key: " + testLaunchKey + "\r\n\r\n"
	_, _ = io.WriteString(local, request)

	next, _ := http.NewRequest("GET", h.phone.URL+"/link/cdp/next", nil)
	next.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(next)
	if err != nil {
		t.Fatal(err)
	}
	var named struct{ Stream string }
	_ = json.NewDecoder(resp.Body).Decode(&named)
	resp.Body.Close()
	if named.Stream == "" {
		t.Fatal("no stream was named")
	}

	phone, err := net.Dial("tcp", strings.TrimPrefix(h.phone.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	defer phone.Close()
	_ = phone.SetDeadline(time.Now().Add(5 * time.Second))
	fmt.Fprintf(phone, "GET /link/cdp/stream/%s HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer %s\r\nConnection: Upgrade\r\nUpgrade: %s\r\n%s: %s\r\n\r\n",
		named.Stream, token, cdpUpgrade, cdpwire.EncodingHeader, cdpwire.Deflate)
	br := bufio.NewReader(phone)
	answer, err := http.ReadResponse(br, nil)
	if err != nil || answer.StatusCode != http.StatusSwitchingProtocols || answer.Header.Get(cdpwire.EncodingHeader) != cdpwire.Deflate {
		t.Fatalf("the stream's answer: %v %v", answer, err)
	}
	packed := cdpwire.Deflated(struct {
		io.Reader
		io.Writer
		io.Closer
	}{br, phone, phone})
	got := make([]byte, len(request))
	if _, err := io.ReadFull(packed, got); err != nil || string(got) != request {
		t.Fatalf("the phone unpacked %q (%v)", got, err)
	}
	_, _ = io.WriteString(packed, "the browser's answer\n")
	line, err := bufio.NewReader(local).ReadString('\n')
	if err != nil || line != "the browser's answer\n" {
		t.Fatalf("the PC's side got %q (%v)", line, err)
	}
}

func TestThePhonesFilesPortIsAPort(t *testing.T) {
	for in, want := range map[string]string{"47830": "47830", "": "", "80": "", "70000": "", "1@evil.com": "", "047830": "47830"} {
		if got := phoneFilesPort(in); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
}
