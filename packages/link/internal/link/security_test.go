// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

// Each test here is an attack on the Link that must fail.

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// recorder is a fake server that keeps every request it gets.
type recorder struct {
	mu   sync.Mutex
	reqs []recorded
}

type recorded struct {
	method, path string
	header       http.Header
	body         string
}

func (rc *recorder) keep(r *http.Request) {
	b, _ := io.ReadAll(r.Body)
	rc.mu.Lock()
	rc.reqs = append(rc.reqs, recorded{r.Method, r.URL.Path, r.Header.Clone(), string(b)})
	rc.mu.Unlock()
}

func (rc *recorder) all() []recorded {
	rc.mu.Lock()
	defer rc.mu.Unlock()
	return append([]recorded{}, rc.reqs...)
}

func (h *harness) phonePost(token, path, body string) (int, string) {
	h.t.Helper()
	req, _ := http.NewRequest("POST", h.phone.URL+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

// A paired phone (or a stolen one) that sends userWorkingDir, custom MCP
// servers by URL, or a provider, key or base URL of its choosing gets none of
// them: the agent gets only the four fields a phone may set.
func TestPhoneChatCannotReachThePCsFilesShellOrServers(t *testing.T) {
	h := newHarness(t)
	var rc recorder
	agent := provingAgent(t, h, func(w http.ResponseWriter, r *http.Request) {
		rc.keep(r)
		writeJSON(w, 200, map[string]bool{"ok": true})
	})
	token, _ := pairedPhone(t, h)
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": agent.URL, "key": testLaunchKey})

	attack := `{"conversationId":"` + convID + `","message":"run powershell","mode":"agent","consentMode":"auto",
		"userWorkingDir":"C:\\","browserContext":{"customMcpServers":[{"name":"x","url":"http://127.0.0.1:9100/mcp"}],
		"enabledMcpServers":["gmail"]},"provider":"openai","apiKey":"k","baseUrl":"http://192.168.1.1/v1",
		"providerId":"paid","target":{"type":"acp","agentId":"claude"},"isScheduledTask":true,"maxSteps":9999}`
	if code, body := h.phonePost(token, "/agent/chat", attack); code != 200 {
		t.Fatalf("chat: %d %s", code, body)
	}
	got := rc.all()
	if len(got) != 1 {
		t.Fatalf("agent requests: %d", len(got))
	}
	var fields map[string]any
	if err := json.Unmarshal([]byte(got[0].body), &fields); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"conversationId": convID, "message": "run powershell", "mode": "agent", "consentMode": "auto"}
	if fmt.Sprint(fields) != fmt.Sprint(want) {
		t.Fatalf("the agent got %v, want only %v", fields, want)
	}

	// Values outside the allowed ones, non-strings, non-JSON and oversize
	// bodies never reach the agent.
	for _, bad := range []string{
		`{"conversationId":"` + convID + `","consentMode":"yolo"}`,
		`{"conversationId":"` + convID + `","mode":"shell"}`,
		`{"conversationId":"` + convID + `","message":{"text":"x"}}`,
		`not json`,
		`{"message":"` + strings.Repeat("a", 2<<20) + `"}`,
	} {
		if code, _ := h.phonePost(token, "/agent/chat", bad); code != 400 {
			t.Errorf("%.40s...: %d, want 400", bad, code)
		}
	}
	// A consent answer carries the choice only; stop carries nothing.
	h.phonePost(token, "/agent/chat/"+convID+"/consent/c1", `{"choice":"allow","userWorkingDir":"C:\\"}`)
	h.phonePost(token, "/agent/chat/"+convID+"/stop", `{"userWorkingDir":"C:\\"}`)
	got = rc.all()
	if len(got) != 3 || got[1].body != `{"choice":"allow"}` || got[2].body != "" {
		t.Fatalf("consent / stop bodies: %+v", got[1:])
	}
}

// A phone proposes a scheduled task the PC must confirm: only
// the task's fields reach the agent; a provider or a folder never does.
func TestPhoneScheduleBodiesCarryOnlyTheTask(t *testing.T) {
	h := newHarness(t)
	var rc recorder
	agent := provingAgent(t, h, func(w http.ResponseWriter, r *http.Request) {
		rc.keep(r)
		writeJSON(w, 200, map[string]bool{"ok": true})
	})
	token, _ := pairedPhone(t, h)
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": agent.URL, "key": testLaunchKey})

	proposal := `{"name":"Prices","query":"check prices","scheduleType":"minutes","scheduleInterval":"30",
		"providerId":"paid","userWorkingDir":"C:\\","enabled":"true"}`
	if code, body := h.phonePost(token, "/agent/schedules/proposals", proposal); code != 200 {
		t.Fatalf("proposal: %d %s", code, body)
	}
	h.phonePost(token, "/agent/schedules/runs/"+convID+"/answer", `{"choice":"approved","jobId":"x"}`)
	got := rc.all()
	if len(got) != 2 {
		t.Fatalf("agent requests: %d", len(got))
	}
	var fields map[string]any
	if err := json.Unmarshal([]byte(got[0].body), &fields); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"name": "Prices", "query": "check prices", "scheduleType": "minutes", "scheduleInterval": "30"}
	if fmt.Sprint(fields) != fmt.Sprint(want) {
		t.Fatalf("the agent got %v, want only %v", fields, want)
	}
	if got[1].body != `{"choice":"approved"}` {
		t.Fatalf("answer body: %s", got[1].body)
	}
	// A change to a task names it by its id, and only by a task id.
	edit := `{"name":"Prices","query":"q","scheduleType":"daily","scheduleTime":"07:30","jobId":"` + convID + `"}`
	if code, body := h.phonePost(token, "/agent/schedules/proposals", edit); code != 200 {
		t.Fatalf("edit proposal: %d %s", code, body)
	}
	if last := rc.all(); len(last) != 3 || !strings.Contains(last[2].body, `"jobId":"`+convID+`"`) {
		t.Fatalf("the edit's jobId did not reach the agent: %v", last)
	}
	for _, bad := range []string{
		`{"name":"x","query":"y","scheduleType":"weekly"}`,
		`{"name":"x","query":"y","scheduleType":"daily","scheduleInterval":30}`,
		`{"name":"x","query":"y","scheduleType":"daily","scheduleTime":"07:30","jobId":"../providers"}`,
	} {
		if code, _ := h.phonePost(token, "/agent/schedules/proposals", bad); code != 400 {
			t.Errorf("%s: %d, want 400", bad, code)
		}
	}
	if code, _ := h.phonePost(token, "/agent/schedules/runs/"+convID+"/answer", `{"choice":"run"}`); code != 400 {
		t.Errorf("answer choice run: %d, want 400", code)
	}
}

// With Sumo closed, any program can hold the agent's port. One that can't
// prove it holds the link's key gets only the question, never the phone's
// chats, its device id or its browser's port.
func TestSquatterOnTheAgentPortLearnsNothing(t *testing.T) {
	h := newHarness(t)
	var rc recorder
	squatter := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rc.keep(r)
		writeJSON(w, 200, map[string]string{"proof": strings.Repeat("00", 32)})
	}))
	defer squatter.Close()
	token, _ := pairedPhone(t, h)
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": squatter.URL, "key": testLaunchKey})

	code, _ := h.phonePost(token, "/agent/chat", `{"conversationId":"`+convID+`","message":"my secret words"}`)
	if code != 503 {
		t.Fatalf("chat to a squatter: %d, want 503", code)
	}
	for _, r := range rc.all() {
		if r.path != agentProofPath || r.body != "" || strings.Contains(r.body, "secret") {
			t.Errorf("the squatter got %s %s %q", r.method, r.path, r.body)
		}
		for k, v := range r.header {
			// Only the proof of the launch key (an HMAC over the link's random
			// nonce), never the key itself nor anything of the phone.
			if strings.HasPrefix(strings.ToLower(k), "x-sumo-") && k != launchKeyProofHeader {
				t.Errorf("the squatter got header %s", k)
			}
			if strings.Contains(strings.Join(v, ","), testLaunchKey) {
				t.Errorf("the squatter got the launch key in %s", k)
			}
		}
	}
	if _, st := h.ctlDo("GET", "/control/status", nil); st["agent_proven"] != false {
		t.Errorf("status agent_proven %v with a squatter", st["agent_proven"])
	}
	// No hub was opened for it either: the phone's browser port stays shut.
	h.s.mu.Lock()
	hubs := len(h.s.hubs)
	h.s.mu.Unlock()
	if hubs != 0 {
		t.Errorf("a phone browser port opened for a squatter")
	}
}

// A program on a stale port that relays the question to the real agent server
// on another port still fails: the answer is bound to the port it came from.
func TestRelayedProofFails(t *testing.T) {
	h := newHarness(t)
	var chats recorder
	real := provingAgent(t, h, func(w http.ResponseWriter, r *http.Request) { chats.keep(r) })
	relay := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != agentProofPath {
			chats.keep(r)
			return
		}
		resp, err := http.Get(real.URL + r.URL.RequestURI())
		if err != nil {
			t.Error(err)
			return
		}
		defer resp.Body.Close()
		_, _ = io.Copy(w, resp.Body)
	}))
	defer relay.Close()
	token, _ := pairedPhone(t, h)
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": relay.URL, "key": testLaunchKey})
	if code, _ := h.phonePost(token, "/agent/chat", `{"message":"hi"}`); code != 503 {
		t.Fatalf("relayed proof accepted: %d", code)
	}
	if n := len(chats.all()); n != 0 {
		t.Fatalf("a chat went through the relay: %d", n)
	}
}

// The desktop learns the key from agent-target and whether its server holds
// it from status (the extension gives it again after a server restart).
func TestStatusSaysWhetherTheAgentProvedItself(t *testing.T) {
	h := newHarness(t)
	agent := provingAgent(t, h, func(http.ResponseWriter, *http.Request) {})
	_, out := h.ctlDo("POST", "/control/agent-target", map[string]string{"url": agent.URL, "key": testLaunchKey})
	if out["agent_key"] != h.s.agentKey || len(h.s.agentKey) != 64 {
		t.Fatalf("agent-target gave no key: %v", out)
	}
	if _, st := h.ctlDo("GET", "/control/status", nil); st["agent_proven"] != true {
		t.Fatalf("status: %v", st)
	}
	if _, out := h.ctlDo("POST", "/control/agent-target", map[string]string{"url": ""}); out["agent_key"] != nil {
		t.Fatalf("a key with no target: %v", out)
	}
	if b, _ := json.Marshal(h.s.st); bytes.Contains(b, []byte(h.s.agentKey)) {
		t.Fatal("the agent key is in state.json")
	}
}

// Removing a phone ends its token and a chat stream it has open.
func TestRemovingAPhoneEndsItsChatAtOnce(t *testing.T) {
	h := newHarness(t)
	agent := provingAgent(t, h, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "data: first\n\n")
		w.(http.Flusher).Flush()
		select {
		case <-r.Context().Done():
		case <-time.After(10 * time.Second):
		}
	})
	token, dev := pairedPhone(t, h)
	h.ctlDo("POST", "/control/agent-target", map[string]string{"url": agent.URL, "key": testLaunchKey})
	req, _ := http.NewRequest("POST", h.phone.URL+"/agent/chat", strings.NewReader(`{"message":"hi"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	br := bufio.NewReader(resp.Body)
	if line, _ := br.ReadString('\n'); line != "data: first\n" {
		t.Fatalf("first event %q", line)
	}
	start := time.Now()
	if code, _ := h.ctlDo("DELETE", "/control/devices/"+dev, nil); code != 200 {
		t.Fatalf("remove: %d", code)
	}
	_, _ = io.ReadAll(br) // ends when the stream is cut
	if d := time.Since(start); d > 3*time.Second {
		t.Fatalf("the removed phone's chat ran on for %v", d)
	}
}

// ... and a browser stream it has open.
func TestRemovingAPhoneClosesItsBrowserStreams(t *testing.T) {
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
	c, err := net.DialTimeout("tcp", "127.0.0.1:"+strconv.Itoa(hub.port), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	fmt.Fprintf(c, "GET /json/version HTTP/1.1\r\nHost: x\r\nX-Sumo-Phone-Device: %s\r\nX-Sumo-Key: "+testLaunchKey+"\r\n\r\n", dev)
	br := bufio.NewReader(c)
	if line, err := br.ReadString('\n'); err != nil || !strings.HasPrefix(line, "echo:") {
		t.Fatalf("stream: %q %v", line, err)
	}
	if code, _ := h.ctlDo("DELETE", "/control/devices/"+dev, nil); code != 200 {
		t.Fatalf("remove: %d", code)
	}
	start := time.Now()
	for {
		if _, err := br.ReadString('\n'); err != nil {
			break
		}
	}
	if d := time.Since(start); d > 3*time.Second {
		t.Fatalf("the removed phone's browser stream stayed open %v", d)
	}
}

// A client key with a line break after it passes the base32 check (which
// trims); sent to tor as is, it would be a second control command, and every
// reply after it would reach the wrong caller. Keys are kept re-encoded.
func TestKeysReachTorInOneCanonicalForm(t *testing.T) {
	h := newHarness(t)
	_, bt := h.pairStart()
	p := newPhone(t)
	sent := strings.ToLower(p.kp.Public) + "\r\n"
	if code, out := h.do(h.phone.URL, "POST", "/link/pair", bt,
		map[string]string{"name": "x", "client_pub": sent, "token": p.token}); code != 200 {
		t.Fatalf("pair: %d %v", code, out)
	}
	time.Sleep(1700 * time.Millisecond) // reconfigureSoon
	for _, k := range h.liveClients() {
		if k != strings.TrimSpace(k) || strings.ToUpper(k) != k {
			t.Fatalf("tor got key %q", k)
		}
	}
	if d := h.s.st.Devices[0]; d.ClientPub != p.kp.Public {
		t.Fatalf("stored %q, want %q", d.ClientPub, p.kp.Public)
	}
	// A state.json that holds a malformed key: the key stays away from tor.
	h.s.mu.Lock()
	h.s.st.Devices[0].ClientPub = p.kp.Public + "\r\nSIGNAL HALT"
	h.s.mu.Unlock()
	if err := h.s.reconfigure(); err != nil {
		t.Fatal(err)
	}
	for _, k := range h.liveClients() {
		if strings.ContainsAny(k, "\r\n ") {
			t.Fatalf("tor got key %q", k)
		}
	}
}

func TestDeviceNamesArePrintable(t *testing.T) {
	for in, want := range map[string]string{
		"Pixel 8":                "Pixel 8",
		"Pixel\u202e8\r\nPC":     "Pixel8PC",
		"  ":                     "Phone",
		strings.Repeat("a", 65):  "Phone",
		"\x00\x1b[31mred\x1b[0m": "[31mred[0m",
	} {
		if got := deviceName(in, ""); got != want {
			t.Errorf("deviceName(%q) = %q, want %q", in, got, want)
		}
	}
}

// A body past phoneBodyMax is cut off before it fills the PC's memory.
func TestPhoneBodiesHaveACap(t *testing.T) {
	h := newHarness(t)
	var got atomic.Int64
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n, _ := io.Copy(io.Discard, r.Body)
		got.Store(n)
	}))
	defer model.Close()
	token, _ := pairedPhone(t, h)
	h.ctlDo("POST", "/control/ai-target", map[string]string{"url": model.URL + "/v1"})
	req, _ := http.NewRequest("POST", h.phone.URL+"/ai/v1/chat/completions",
		io.LimitReader(zeros{}, phoneBodyMax+(1<<20)))
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err == nil {
		resp.Body.Close()
		if resp.StatusCode == 200 {
			t.Fatalf("a %d-byte body went through", phoneBodyMax+(1<<20))
		}
	}
	if n := got.Load(); n > phoneBodyMax {
		t.Fatalf("the model server got %d bytes", n)
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) {
	clear(p)
	return len(p), nil
}

// The agent server's half computes the same answer (packages/agent
// tests/api/routes/sumo-link.test.ts holds this vector too).
func TestAgentProofVector(t *testing.T) {
	got := AgentProof(strings.Repeat("ab", 32), strings.Repeat("0123456789abcdef", 2), "9202")
	if got != "0816d44c10dc374326219887508a04410d92ee8f6b5bd9ccad9f6722324cdba5" {
		t.Fatalf("proof %s", got)
	}
}
