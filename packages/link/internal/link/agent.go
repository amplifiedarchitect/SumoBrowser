// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"bufio"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"sumo/link/internal/cdpwire"
)

// The phone's assistant. The PC's agent runs the phone's chats and drives the
// phone's browser:
//
//   - /agent/... is the agent server's chat and conversation routes, for a paired
//     phone only. The link adds which phone is asking (the local port where its
//     browser answers CDP) and the model ticked for Sumo Link.
//   - /link/cdp/... is the phone's browser. The phone helper waits on
//     /link/cdp/next; each connection to the phone's local CDP port (127.0.0.1,
//     opened by the agent server) becomes a stream that the phone dials back on
//     /link/cdp/stream/<id> and pipes to its browser's DevTools socket.

const (
	phoneCDPHeader   = "X-Sumo-Phone-Cdp"
	phoneModelHeader = "X-Sumo-Phone-Model"
	// phoneDeviceHeader names the paired phone a chat comes from; the agent
	// server sends it back on every connection to that phone's CDP port, and
	// the port admits only its own phone's id.
	phoneDeviceHeader = "X-Sumo-Phone-Device"
	// phoneFilesHeader is the one X-Sumo header a phone sets itself: the port
	// on the phone where its helper opens the PC folder's files. The agent
	// server puts it in the file's address on the phone. Checked to be a port.
	phoneFilesHeader = "X-Sumo-Phone-Files"
	// launchKeyHeader carries the agent server's per-launch key: the server
	// takes no request without it, and a phone's CDP port admits only the
	// agent server that sends it.
	launchKeyHeader = "X-Sumo-Key"
	// launchKeyProofHeader is how the proof question shows the key without
	// giving it away: whatever holds the agent port has not proved itself yet
	// (LaunchKeyProof).
	launchKeyProofHeader = "X-Sumo-Key-Proof"
	cdpUpgrade           = "sumo-cdp"
	// The agent server takes requests from loopback that carry Sumo's own
	// origin, the agent extension's (SUMO_APP_ORIGIN, apps/server/src/api/
	// utils/cors.ts); any other Origin is refused before a route runs. The
	// link relays the paired phone, which speaks for the same person.
	sumoAppOrigin = "chrome-extension://ecofhaglfmcenbodjofeljcmbjidndea"
)

// Timings; tests shorten them.
var (
	cdpNextWait   = 25 * time.Second // one long poll; the phone asks again when it ends
	cdpStreamWait = 30 * time.Second // a local connection waits this long for the phone
	cdpIdle       = 10 * time.Minute // no poll from the phone this long: its local port closes
)

var launchKeyRE = regexp.MustCompile(`^[0-9a-f]{64}$`)

// fileTokenRE: the name the agent server gave one folder for one phone.
var fileTokenRE = regexp.MustCompile(`^[0-9a-f]{32}$`)

var uuidRE = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// agentRoute: the agent routes a phone may call. The files of a folder a chat
// opened on it (by that folder's token: N2), chats, the conversation list and
// scheduled tasks (read the list, propose a task the PC must
// confirm, delete a task, tick a finished run) only; never providers,
// credentials, settings or the desktop's panels.
func agentRoute(method, path string) bool {
	seg := strings.Split(strings.Trim(path, "/"), "/")
	id := len(seg) > 1 && uuidRE.MatchString(seg[1])
	switch {
	case len(seg) >= 2 && seg[0] == "phone-files" && fileTokenRE.MatchString(seg[1]):
		return method == http.MethodGet || method == http.MethodHead
	case len(seg) == 2 && seg[0] == "schedules" && seg[1] == "inbox":
		return method == http.MethodGet
	case len(seg) == 2 && seg[0] == "schedules" && seg[1] == "proposals":
		return method == http.MethodPost
	case len(seg) == 3 && seg[0] == "schedules" && seg[1] == "tasks" && uuidRE.MatchString(seg[2]):
		return method == http.MethodDelete
	case len(seg) == 4 && seg[0] == "schedules" && seg[1] == "runs" &&
		uuidRE.MatchString(seg[2]) && seg[3] == "answer":
		return method == http.MethodPost
	case len(seg) == 1 && seg[0] == "chat":
		return method == http.MethodPost
	case len(seg) == 3 && seg[0] == "chat" && id:
		switch seg[2] {
		case "state", "stream", "consent":
			return method == http.MethodGet
		case "stop":
			return method == http.MethodPost
		}
	case len(seg) == 4 && seg[0] == "chat" && id && seg[2] == "consent":
		return method == http.MethodPost && seg[3] != ""
	case len(seg) == 1 && seg[0] == "conversations":
		return method == http.MethodGet
	case len(seg) == 2 && seg[0] == "conversations" && id:
		return method == http.MethodGet || method == http.MethodDelete
	}
	return false
}

// phoneChatMax: a chat message, never a file (the phone sends none).
const phoneChatMax = 1 << 20

// phoneAgentBody is the body the agent server gets for a phone's request,
// rebuilt from the fields a phone may set. The agent
// server takes many more on /chat (a working folder on the PC, which brings
// its shell and file tools; MCP servers by URL; a provider, key or base URL);
// a paired phone, or one in a thief's hands, sends none of them. Nil: no body.
func phoneAgentBody(r *http.Request, path string) ([]byte, error) {
	if r.Method != http.MethodPost {
		return nil, nil
	}
	var allowed map[string][]string // field -> its allowed values (nil: any string)
	switch seg := strings.Split(strings.Trim(path, "/"), "/"); {
	case len(seg) == 1 && seg[0] == "chat":
		allowed = map[string][]string{
			"conversationId": nil,
			"message":        nil,
			"mode":           {"chat", "agent"},
			"consentMode":    {"manual", "auto", "social"},
		}
	case len(seg) == 4 && seg[0] == "schedules" && seg[3] == "answer":
		allowed = map[string][]string{"choice": {"approved", "seen"}}
	case len(seg) == 4 && seg[2] == "consent":
		allowed = map[string][]string{"choice": nil}
	case len(seg) == 2 && seg[0] == "schedules" && seg[1] == "proposals":
		// A task, or a change to one (jobId), that the PC runs or changes only
		// once its person confirms it.
		allowed = map[string][]string{
			"name":             nil,
			"query":            nil,
			"scheduleType":     {"daily", "hourly", "minutes"},
			"scheduleTime":     nil,
			"scheduleInterval": nil,
			"jobId":            nil,
		}
	default:
		return nil, nil // stop: no body
	}
	var in map[string]json.RawMessage
	if err := json.NewDecoder(http.MaxBytesReader(nil, r.Body, phoneChatMax)).Decode(&in); err != nil {
		return nil, errors.New("the request is not a JSON object")
	}
	out := map[string]string{}
	for k, raw := range in {
		values, ok := allowed[k]
		if !ok {
			continue // a field a phone may not set: dropped
		}
		var v string
		if err := json.Unmarshal(raw, &v); err != nil {
			return nil, fmt.Errorf("%s must be a string", k)
		}
		if values != nil && !slices.Contains(values, v) {
			return nil, fmt.Errorf("%s may not be %q", k, v)
		}
		if k == "jobId" && !uuidRE.MatchString(v) {
			return nil, errors.New("jobId must be a task id")
		}
		out[k] = v
	}
	return json.Marshal(out)
}

// phoneFilesPort: the port the phone named, or "" when it is not one.
func phoneFilesPort(v string) string {
	if n, err := strconv.Atoi(v); err == nil && n >= 1024 && n <= 65535 {
		return strconv.Itoa(n)
	}
	return ""
}

// handleAgent passes a paired phone's chat to the PC's agent server.
func (s *Server) handleAgent(w http.ResponseWriter, r *http.Request, dev *Device) {
	rest := strings.TrimPrefix(r.URL.Path, "/agent")
	if !agentRoute(r.Method, rest) {
		fail(w, http.StatusNotFound, "this route is not available to the phone")
		return
	}
	body, err := phoneAgentBody(r, rest)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.mu.Lock()
	raw, model, key, launchKey := s.st.AgentTarget, s.st.AITarget, s.agentKey, s.launchKey
	s.mu.Unlock()
	if raw == "" {
		fail(w, http.StatusServiceUnavailable, "the PC's assistant is not running")
		return
	}
	target, err := LocalTarget(raw)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "the PC's assistant address is not local")
		return
	}
	// Whatever answers on the port must prove it is this PC's Sumo before it
	// learns anything of the phone (its chat, its id, its browser's port):
	// with Sumo closed, any program could hold that port.
	if err := proveAgent(r.Context(), target, key, launchKey); err != nil {
		log.Printf("phone chat held back: the agent server did not prove itself: %v", err)
		fail(w, http.StatusServiceUnavailable, "the PC's assistant is not running: open Sumo on the PC")
		return
	}
	hub, err := s.cdpHub(dev.ID)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "could not connect to the phone's browser")
		return
	}
	p := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Scheme, pr.Out.URL.Host = target.Scheme, target.Host
			pr.Out.URL.Path, pr.Out.URL.RawPath = target.Path+rest, ""
			pr.Out.Host = target.Host
			files := phoneFilesPort(pr.In.Header.Get(phoneFilesHeader))
			// Nothing the phone sent speaks for the PC: its token, cookies,
			// referrer and any header of ours are dropped, then ours are set.
			for k := range pr.Out.Header {
				if strings.HasPrefix(strings.ToLower(k), "x-sumo-") {
					pr.Out.Header.Del(k)
				}
			}
			pr.Out.Header.Del("Authorization")
			pr.Out.Header.Del("Cookie")
			pr.Out.Header.Del("Referer")
			pr.Out.Header.Set("Origin", sumoAppOrigin)
			pr.Out.Header.Set(phoneCDPHeader, strconv.Itoa(hub.port))
			pr.Out.Header.Set(phoneDeviceHeader, dev.ID)
			pr.Out.Header.Set(launchKeyHeader, launchKey)
			if model != "" {
				pr.Out.Header.Set(phoneModelHeader, model)
			}
			if files != "" {
				pr.Out.Header.Set(phoneFilesHeader, files)
			}
			pr.Out.Header.Del("Content-Encoding")
			pr.Out.Header.Del("Content-Length")
			if body == nil {
				pr.Out.Body, pr.Out.ContentLength = http.NoBody, 0
			} else {
				pr.Out.Body, pr.Out.ContentLength = io.NopCloser(bytes.NewReader(body)), int64(len(body))
				pr.Out.Header.Set("Content-Type", "application/json")
			}
		},
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			fail(w, http.StatusBadGateway, "the PC's assistant is not responding")
		},
	}
	p.ServeHTTP(w, r)
}

// Proof that the agent server is this PC's Sumo: the link keeps a key
// (made at each start, never on disk) that only the desktop's extension learns
// (control API), and the extension gives it to its own agent server (POST
// /sumo-link/key). Before each phone request the link asks GET
// /sumo-link/prove?nonce=<random> and checks the answer, HMAC-SHA256 with the
// key over "sumo-link-agent-proof|<nonce>|<port>": the port the server
// listens on, so a program on a stale port can't relay the question to the
// real server on another one.
const (
	agentProofPath    = "/sumo-link/prove"
	agentProofPrefix  = "sumo-link-agent-proof|"
	launchProofPrefix = "sumo-launch-key-proof|"
)

var proofClient = &http.Client{
	Timeout:       3 * time.Second,
	Transport:     &http.Transport{Proxy: nil, DisableKeepAlives: true},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// AgentProof is the answer a real agent server gives for nonce (the agent
// server's side of it lives in packages/agent: routes/sumo-link.ts).
func AgentProof(key, nonce, port string) string {
	m := hmac.New(sha256.New, []byte(key))
	m.Write([]byte(agentProofPrefix + nonce + "|" + port))
	return hex.EncodeToString(m.Sum(nil))
}

// LaunchKeyProof is what the proof question carries instead of the launch key
// (the agent server's requireLaunchKey checks it): HMAC-SHA256 with the key over
// "sumo-launch-key-proof|<nonce>". A program squatting on the agent port learns
// nothing it can use.
func LaunchKeyProof(launchKey, nonce string) string {
	m := hmac.New(sha256.New, []byte(launchKey))
	m.Write([]byte(launchProofPrefix + nonce))
	return hex.EncodeToString(m.Sum(nil))
}

func proveAgent(ctx context.Context, target *url.URL, key, launchKey string) error {
	if key == "" || launchKey == "" {
		return errors.New("no key yet: Sumo on the PC has not registered its assistant")
	}
	port := target.Port()
	if port == "" {
		port = map[string]string{"http": "80", "https": "443"}[target.Scheme]
	}
	nonce := newStreamID()
	u := *target
	u.Path, u.RawPath, u.RawQuery = target.Path+agentProofPath, "", "nonce="+nonce
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return err
	}
	req.Header.Set(launchKeyProofHeader, LaunchKeyProof(launchKey, nonce))
	resp, err := proofClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("answered %d", resp.StatusCode)
	}
	var got struct {
		Proof string `json:"proof"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<10)).Decode(&got); err != nil {
		return err
	}
	mac, err := hex.DecodeString(got.Proof)
	want, _ := hex.DecodeString(AgentProof(key, nonce, port))
	if err != nil || !hmac.Equal(mac, want) {
		return errors.New("wrong proof")
	}
	return nil
}

// handleAgentTarget is POST /control/agent-target {url, key}: where the PC's
// agent server answers (the desktop sets it as it starts; "" turns phone chats
// off) and the per-launch key it takes on every request (kept in memory only).
// The answer carries agent_key, which the desktop gives its agent server.
func (s *Server) handleAgentTarget(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL string `json:"url"`
		Key string `json:"key"`
	}
	if err := readJSON(r, &req); err != nil {
		fail(w, http.StatusBadRequest, "need url")
		return
	}
	if req.Key != "" && !launchKeyRE.MatchString(req.Key) {
		fail(w, http.StatusBadRequest, "key must be 64 hex characters")
		return
	}
	target := ""
	if req.URL != "" {
		u, err := LocalTarget(req.URL)
		if err != nil {
			fail(w, http.StatusBadRequest, err.Error())
			return
		}
		target = u.String()
	}
	s.mu.Lock()
	s.st.AgentTarget = target
	s.save()
	if target == "" {
		s.launchKey = ""
	} else if req.Key != "" {
		s.launchKey = req.Key
	}
	key := s.agentKey
	s.mu.Unlock()
	out := map[string]string{"agent_target": target}
	if target != "" {
		out["agent_key"] = key
	}
	writeJSON(w, http.StatusOK, out)
}

// cdpHub is one phone's browser on this PC: a local port for the agent server,
// and the connections on it waiting for the phone to dial back.
type cdpHub struct {
	ln      net.Listener
	port    int
	device  string        // the paired phone this port is for
	key     func() string // the agent server's launch key now ("" admits no one)
	waiting chan string   // stream ids for the phone's long poll

	mu      sync.Mutex
	pending map[string]chan net.Conn // id -> where the phone's stream goes
	seen    time.Time                // the phone's last poll or stream
	closed  bool
}

// cdpHub returns the phone's hub, opening its local port on first use.
func (s *Server) cdpHub(deviceID string) (*cdpHub, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.hubs == nil {
		s.hubs = map[string]*cdpHub{}
	}
	if h := s.hubs[deviceID]; h != nil && !h.isClosed() {
		h.touch()
		return h, nil
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	h := &cdpHub{ln: ln, port: ln.Addr().(*net.TCPAddr).Port, device: deviceID, waiting: make(chan string, 16),
		pending: map[string]chan net.Conn{}, seen: time.Now(), key: s.currentLaunchKey}
	s.hubs[deviceID] = h
	go h.accept()
	go h.closeWhenIdle(s.stop)
	return h, nil
}

// dropHub closes a removed phone's port.
func (s *Server) dropHub(deviceID string) {
	s.mu.Lock()
	h := s.hubs[deviceID]
	delete(s.hubs, deviceID)
	s.mu.Unlock()
	if h != nil {
		h.close()
	}
}

func (h *cdpHub) touch() {
	h.mu.Lock()
	h.seen = time.Now()
	h.mu.Unlock()
}

func (h *cdpHub) isClosed() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.closed
}

func (h *cdpHub) close() {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	h.closed = true
	h.mu.Unlock()
	_ = h.ln.Close()
}

func (h *cdpHub) closeWhenIdle(stop <-chan struct{}) {
	t := time.NewTicker(cdpIdle / 10)
	defer t.Stop()
	for {
		select {
		case <-stop:
			h.close()
			return
		case <-t.C:
			h.mu.Lock()
			idle := time.Since(h.seen) > cdpIdle
			h.mu.Unlock()
			if idle {
				h.close()
				return
			}
		}
	}
}

// accept turns each local connection into a stream request for the phone.
func (h *cdpHub) accept() {
	for {
		c, err := h.ln.Accept()
		if err != nil {
			return
		}
		go h.serve(c)
	}
}

func (h *cdpHub) serve(conn net.Conn) {
	local, ok := h.admit(conn)
	if !ok {
		return
	}
	id := newStreamID()
	got := make(chan net.Conn, 1)
	h.mu.Lock()
	h.pending[id] = got
	h.mu.Unlock()
	defer func() {
		h.mu.Lock()
		delete(h.pending, id)
		h.mu.Unlock()
	}()
	select {
	case h.waiting <- id:
	default: // too many waiting: the phone is not polling
		_ = local.Close()
		return
	}
	select {
	case remote := <-got:
		if remote == nil {
			_ = local.Close()
			return
		}
		pipe(local, remote)
	case <-time.After(cdpStreamWait):
		h.mu.Lock()
		_, still := h.pending[id]
		delete(h.pending, id)
		h.mu.Unlock()
		if !still { // the phone took the stream just now: its end is on the way
			if remote := <-got; remote != nil {
				pipe(local, remote)
				return
			}
		}
		_ = local.Close()
	}
}

// handleCDPNext is GET /link/cdp/next: the phone's long poll for a stream to open.
func (s *Server) handleCDPNext(w http.ResponseWriter, r *http.Request, dev *Device) {
	h, err := s.cdpHub(dev.ID)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "could not connect to the phone's browser")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), cdpNextWait)
	defer cancel()
	for {
		select {
		case id := <-h.waiting:
			h.mu.Lock()
			_, live := h.pending[id]
			h.mu.Unlock()
			if !live { // its local connection gave up waiting
				continue
			}
			writeJSON(w, http.StatusOK, map[string]string{"stream": id})
			return
		case <-ctx.Done():
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}
}

// handleCDPStream is GET /link/cdp/stream/{id} with Upgrade: sumo-cdp: the
// phone's end of one stream, joined to the local connection that asked for it.
func (s *Server) handleCDPStream(w http.ResponseWriter, r *http.Request, dev *Device) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), cdpUpgrade) {
		fail(w, http.StatusBadRequest, "need Upgrade: "+cdpUpgrade)
		return
	}
	h, err := s.cdpHub(dev.ID)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "could not connect to the phone's browser")
		return
	}
	id := r.PathValue("id")
	h.mu.Lock()
	got := h.pending[id]
	delete(h.pending, id)
	h.mu.Unlock()
	if got == nil {
		fail(w, http.StatusNotFound, "no such stream")
		return
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		got <- nil // the local side closes now
		fail(w, http.StatusInternalServerError, "cannot take over the connection")
		return
	}
	conn, buf, err := hj.Hijack()
	if err != nil {
		got <- nil
		return
	}
	// A phone that asks for it gets the stream packed (cdpwire): both say so.
	packed := strings.EqualFold(r.Header.Get(cdpwire.EncodingHeader), cdpwire.Deflate)
	encoding := ""
	if packed {
		encoding = cdpwire.EncodingHeader + ": " + cdpwire.Deflate + "\r\n"
	}
	_, _ = io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: "+cdpUpgrade+"\r\n"+encoding+"\r\n")
	// The stream outlives this request: removing the phone closes it.
	bc := &bufferedConn{Conn: conn, r: buf.Reader}
	bc.stop = context.AfterFunc(s.deviceContext(dev.ID), func() { _ = conn.Close() })
	if packed {
		got <- &packedConn{Conn: bc, rw: cdpwire.Deflated(bc)}
		return
	}
	got <- bc
}

// packedConn is a phone's stream whose bytes travel deflated (cdpwire).
type packedConn struct {
	net.Conn
	rw io.ReadWriter
}

func (c *packedConn) Read(p []byte) (int, error)  { return c.rw.Read(p) }
func (c *packedConn) Write(p []byte) (int, error) { return c.rw.Write(p) }

// bufferedConn reads what the server had already buffered before the raw
// socket; closing it also forgets the phone's revocation hook.
type bufferedConn struct {
	net.Conn
	r    *bufio.Reader
	stop func() bool
}

func (c *bufferedConn) Read(p []byte) (int, error) { return c.r.Read(p) }

func (c *bufferedConn) Close() error {
	if c.stop != nil {
		c.stop()
	}
	return c.Conn.Close()
}

// pipe copies both ways until either side ends, then closes both.
// admit reads the connection's first request and lets it through only when it
// names this hub's phone (X-Sumo-Phone-Device). A port is found by number, and a
// closed one's number can come back for another phone: an old connection that
// dials it again is refused here and never reaches the wrong phone's browser.
// The bytes read are replayed to the phone unchanged.
func (h *cdpHub) admit(local net.Conn) (net.Conn, bool) {
	var seen bytes.Buffer
	_ = local.SetReadDeadline(time.Now().Add(cdpStreamWait))
	req, err := http.ReadRequest(bufio.NewReader(io.TeeReader(local, &seen)))
	_ = local.SetReadDeadline(time.Time{})
	if err != nil || req.Header.Get(phoneDeviceHeader) != h.device || !h.keyOK(req.Header.Get(launchKeyHeader)) {
		_, _ = io.WriteString(local, "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
		_ = local.Close()
		return nil, false
	}
	return &replayConn{Conn: local, r: io.MultiReader(&seen, local)}, true
}

// keyOK: the connection sent the agent server's launch key (constant time).
func (h *cdpHub) keyOK(got string) bool {
	want := ""
	if h.key != nil {
		want = h.key()
	}
	return want != "" && subtle.ConstantTimeCompare([]byte(got), []byte(want)) == 1
}

// currentLaunchKey is the agent server's launch key the desktop gave last.
func (s *Server) currentLaunchKey() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.launchKey
}

// replayConn is a connection whose first bytes were already read once.
type replayConn struct {
	net.Conn
	r io.Reader
}

func (c *replayConn) Read(p []byte) (int, error) { return c.r.Read(p) }

func pipe(a, b net.Conn) {
	done := make(chan struct{}, 2)
	cp := func(dst, src net.Conn) {
		_, _ = io.Copy(dst, src)
		done <- struct{}{}
	}
	go cp(a, b)
	go cp(b, a)
	<-done
	_ = a.Close()
	_ = b.Close()
	<-done
}

func newStreamID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
