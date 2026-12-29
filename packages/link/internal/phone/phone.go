// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package phone is Sumo Link's phone half. The Sumo Android app runs it as
// a child process: it keeps the phone's own tor, pairs with the PC from the QR, and serves on 127.0.0.1
//
//	ANY  /v2/...                      the browser's sync engine -> http://<onion>/s/<token>/v2/... (no secret:
//	                                  every sync request is signed with the chain's seed)
//	POST /link/<secret>/pair          {"payload","name"} -> {"device_id","onion","seed"}
//	GET  /link/<secret>/status        {"paired","onion","device_id","tor_progress","reachable","last_ok","error"}
//	POST /link/<secret>/check         /link/info now; rotates the key when due, follows a new address
//	POST /link/<secret>/unpair        forgets the pairing
//	ANY  /link/<secret>/ai/v1/...     the PC's model, as the phone (Authorization: Bearer <token>)
//	POST /link/<secret>/quit
//
// Only Host 127.0.0.1:<port> or localhost:<port> is served (DNS rebinding).
package phone

import (
	"context"
	"crypto/cipher"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Config for a Helper.
type Config struct {
	Dir      string   // state folder (created 0700): secret, state.bin, tor/
	Key      []byte   // 32 bytes: state.bin is encrypted with it; the app keeps it in the phone's key store
	TorExe   string   // tor, or what Launcher runs (Android: "<apk>!/lib/arm64-v8a/libTor.so")
	Launcher []string // Android: [/system/bin/linker64]; empty: TorExe runs itself
	// RunTor runs tor inside this process, in place of TorExe (iOS).
	RunTor func(args []string) error
	// Browser reaches a browser that is part of this process (iOS); nil: the DevTools socket of the app's own.
	Browser *AppBrowser
	// NoBrowser: this device never lends its browser to the PC's agent (a computer linked to another one:
	// SumoLink never lets one computer drive another).
	NoBrowser bool
	// Kind is what this device says it is on every request to the PC: "phone" (also when empty) or
	// "computer". The PC gives a computer the assistant only, and sync once approved.
	Kind string
}

// Helper is one phone's Sumo Link.
type Helper struct {
	cfg       Config
	secret    string
	statePath string
	seal      cipher.AEAD // state.bin's
	port      int         // the port Run listens on (the Host check)

	ctx  context.Context // ends at Quit
	quit context.CancelFunc
	wg   sync.WaitGroup // the check loop and the browser's bridge

	mu        sync.Mutex
	st        *State // nil: not paired; replaced, never changed in place
	reachable bool
	lastErr   string
	syncChain string // the PC's sync chain, from its last /link/info
	cancelOp  context.CancelFunc

	soon chan struct{} // wakes checkLoop

	opMu sync.Mutex // one pair / check / unpair at a time

	*sharedTor      // carries this link, and the others of a Group (group.go)
	ownsTor    bool // tor ends with this helper

	browser browserBridge // the phone's browser, for the PC's agent (browser.go)

	rt   http.RoundTripper                                        // to the PC, through tor
	dial func(ctx context.Context, addr string) (net.Conn, error) // tor's SOCKS port; tests replace it
}

// New loads the secret and the pairing from cfg.Dir (made at the first start).
func New(cfg Config) (*Helper, error) { return newLink(cfg, nil) }

// newLink is New with the tor that carries the link; nil: one of its own.
func newLink(cfg Config, carrier *sharedTor) (*Helper, error) {
	seal, err := newSeal(cfg.Key)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(cfg.Dir, 0o700); err != nil {
		return nil, err
	}
	if err := os.Chmod(cfg.Dir, 0o700); err != nil {
		return nil, err
	}
	secret, err := loadSecret(cfg.Dir)
	if err != nil {
		return nil, err
	}
	h := &Helper{cfg: cfg, secret: secret, statePath: filepath.Join(cfg.Dir, "state.bin"), seal: seal, soon: make(chan struct{}, 1)}
	h.ctx, h.quit = context.WithCancel(context.Background())
	if h.sharedTor = carrier; carrier == nil {
		h.sharedTor, h.ownsTor = newTor(h.ctx, cfg, filepath.Join(cfg.Dir, "tor")), true
	}
	if h.st, err = loadState(h.statePath, seal); err != nil {
		log.Printf("state.bin: %v (starting unpaired)", err)
		h.st = nil
	}
	old := filepath.Join(cfg.Dir, "state.json")
	if h.st != nil {
		_ = os.Remove(old) // paired since: the older pairing is of no use
	} else if h.st, err = importState(old, h.statePath, seal); err != nil {
		log.Printf("state.json: %v", err)
	}
	if h.st != nil {
		h.setKey(h, h.st.Onion, h.st.Private)
	}
	h.dial = h.dialTor
	h.rt = watched{h: h, RoundTripper: &http.Transport{
		DialContext:       func(ctx context.Context, _, addr string) (net.Conn, error) { return h.dial(ctx, addr) },
		DisableKeepAlives: true, // the PC's onion is re-added on each key change: no stale connections
	}}
	return h, nil
}

// Run serves on ln (127.0.0.1) until Quit, then stops tor. tor starts now when the phone is paired.
func (h *Helper) Run(ln net.Listener) error {
	h.port = ln.Addr().(*net.TCPAddr).Port
	srv := &http.Server{Handler: h, ReadHeaderTimeout: 30 * time.Second}
	go func() {
		<-h.ctx.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if srv.Shutdown(ctx) != nil {
			_ = srv.Close()
		}
	}()
	if h.state() != nil {
		h.startTor()
	}
	h.wg.Go(h.checkLoop)
	err := srv.Serve(ln)
	if errors.Is(err, http.ErrServerClosed) {
		err = nil
	}
	h.quit()
	h.wg.Wait()
	if h.ownsTor {
		h.sharedTor.wg.Wait()
	}
	return err
}

// Quit ends Run.
func (h *Helper) Quit() { h.quit() }

// fileHostRE: http://<token>.localhost:<port>/..., the PC folder's files on the
// phone. Each folder is a page origin of its own, apart from this
// listener's own names, so a page made by the assistant can't reach the link's
// routes as their own page would.
var fileHostRE = regexp.MustCompile(`^([0-9a-f]{32})\.localhost:([0-9]+)$`)

// filesHeader tells the PC the port those addresses use.
const filesHeader = "X-Sumo-Phone-Files"

// kindHeader: what this device is (Config.Kind), on every request to the PC.
const kindHeader = "X-Sumo-Link-Kind"

func (h *Helper) kind() string {
	if h.cfg.Kind == "" {
		return "phone"
	}
	return h.cfg.Kind
}

// serveFile answers a page's request for a file of the PC's folder. The token
// in the name is the permission; the PC checks it, the phone and the path.
func (h *Helper) serveFile(w http.ResponseWriter, r *http.Request, token string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		fail(w, http.StatusMethodNotAllowed, "use GET")
		return
	}
	p := r.URL.Path
	if hasDotSegment(p) {
		fail(w, http.StatusBadRequest, "bad path")
		return
	}
	h.proxy(w, r, func(*State) string { return "/agent/phone-files/" + token + p }, true)
}

func (h *Helper) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if m := fileHostRE.FindStringSubmatch(r.Host); m != nil && m[2] == strconv.Itoa(h.port) {
		h.serveFile(w, r, m[1])
		return
	}
	if !h.hostOK(r.Host) {
		fail(w, http.StatusForbidden, "wrong Host")
		return
	}
	p := r.URL.Path
	if hasDotSegment(p) {
		fail(w, http.StatusBadRequest, "bad path")
		return
	}
	if p == "/v2" || strings.HasPrefix(p, "/v2/") {
		h.proxy(w, r, func(st *State) string { return "/s/" + st.Token + p }, false)
		return
	}
	rest, ok := h.underSecret(p)
	if !ok {
		fail(w, http.StatusNotFound, "not found")
		return
	}
	if strings.HasPrefix(rest, "/ai/v1/") || strings.HasPrefix(rest, "/agent/") {
		h.proxy(w, r, func(*State) string { return rest }, true)
		return
	}
	var method string
	var fn http.HandlerFunc
	switch rest {
	case "/pair":
		method, fn = http.MethodPost, h.handlePair
	case "/code":
		method, fn = http.MethodPost, h.handleCode
	case "/status":
		method, fn = http.MethodGet, h.handleStatus
	case "/check":
		method, fn = http.MethodPost, h.handleCheck
	case "/unpair":
		method, fn = http.MethodPost, h.handleUnpair
	case "/quit":
		method, fn = http.MethodPost, h.handleQuit
	case "/browser":
		method, fn = http.MethodPost, h.handleBrowser
	default:
		fail(w, http.StatusNotFound, "not found")
		return
	}
	if r.Method != method {
		w.Header().Set("Allow", method)
		fail(w, http.StatusMethodNotAllowed, "use "+method)
		return
	}
	fn(w, r)
}

// hostOK: only this listener's own names, so a web page can't reach it through DNS rebinding.
func (h *Helper) hostOK(host string) bool {
	port := strconv.Itoa(h.port)
	return host == "127.0.0.1:"+port || host == "localhost:"+port
}

// underSecret returns the path after /link/<secret> when the secret matches (constant time).
func (h *Helper) underSecret(p string) (string, bool) {
	s, ok := strings.CutPrefix(p, "/link/")
	if !ok {
		return "", false
	}
	got, rest, _ := strings.Cut(s, "/")
	if subtle.ConstantTimeCompare([]byte(got), []byte(h.secret)) != 1 {
		return "", false
	}
	return "/" + rest, true
}

func hasDotSegment(p string) bool {
	for _, s := range strings.Split(p, "/") {
		if s == "." || s == ".." {
			return true
		}
	}
	return false
}

// proxy passes the request to the PC over the onion at path(pairing), streaming both ways (SSE, the
// 55 s /v2/notify). asPhone: it goes as the phone (its token in Authorization); else the caller's own
// Authorization (go-sync's signed token) goes through.
func (h *Helper) proxy(w http.ResponseWriter, r *http.Request, path func(*State) string, asPhone bool) {
	st, ready := h.peer()
	switch {
	case st == nil:
		fail(w, http.StatusServiceUnavailable, "not paired")
		return
	case !ready:
		fail(w, http.StatusServiceUnavailable, "Tor is still connecting")
		return
	}
	onion := st.Onion + ".onion"
	// What the log may name: never the outgoing path (the sync path holds the token), nor this listener's secret.
	local := r.URL.Path
	if rest, ok := h.underSecret(local); ok {
		local = rest
	}
	(&httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Scheme, pr.Out.URL.Host, pr.Out.Host = "http", onion, onion
			pr.Out.URL.Path, pr.Out.URL.RawPath = path(st), ""
			pr.Out.Header.Del("Cookie")
			pr.Out.Header.Set(kindHeader, h.kind())
			if asPhone {
				pr.Out.Header.Set("Authorization", "Bearer "+st.Token)
				pr.Out.Header.Set(filesHeader, strconv.Itoa(h.port))
			}
		},
		Transport:     h.rt,
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			log.Printf("%s %s: %v", r.Method, local, err)
			fail(w, http.StatusBadGateway, "the PC is not responding")
		},
	}).ServeHTTP(w, r)
}

// Status is GET /link/<secret>/status. It makes no network call.
type Status struct {
	Paired      bool   `json:"paired"`
	Onion       string `json:"onion"`
	DeviceID    string `json:"device_id"`
	TorProgress int    `json:"tor_progress"` // 0-100
	Reachable   bool   `json:"reachable"`    // the last call to the PC was answered
	LastOK      int64  `json:"last_ok"`      // unix seconds, 0: never
	Error       string `json:"error"`
	SyncChain   string `json:"sync_chain,omitempty"` // the PC's chain, once its /link/info answered
}

// Status is the helper's state now.
func (h *Helper) Status() Status {
	_, progress, torErr := h.torState()
	h.mu.Lock()
	defer h.mu.Unlock()
	s := Status{Paired: h.st != nil, TorProgress: progress, Error: h.lastErr}
	if torErr != "" {
		s.Error = torErr
	}
	if h.st != nil {
		s.Onion, s.DeviceID, s.LastOK, s.Reachable = h.st.Onion+".onion", h.st.DeviceID, h.st.LastOK, h.reachable
		s.SyncChain = h.syncChain
	}
	return s
}

func (h *Helper) handleStatus(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, h.Status())
}

func (h *Helper) handlePair(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Payload string `json:"payload"`
		Name    string `json:"name"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "payload and name are required")
		return
	}
	st, seed, code, err := h.Pair(r.Context(), req.Payload, req.Name)
	if err != nil {
		fail(w, code, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"device_id": st.DeviceID, "onion": st.Onion + ".onion", "seed": seed})
}

// Pair pairs with a pairing's text (a scanned QR, or what a typed code gave) and returns the new state
// and the text's sync seed; on failure the HTTP status for the caller.
func (h *Helper) Pair(ctx context.Context, payload, name string) (*State, string, int, error) {
	c, err := ParseCode(payload)
	if err != nil {
		return nil, "", http.StatusBadRequest, err
	}
	// Refused at once while paired (a check may hold the operation lock for minutes), and again under it.
	if h.state() != nil {
		return nil, "", http.StatusConflict, errors.New("this phone is already paired. Disconnect it first")
	}
	ctx, done := h.beginOp(ctx) // the caller gives up: the pairing stops
	defer done()
	if h.state() != nil {
		return nil, "", http.StatusConflict, errors.New("this phone is already paired. Disconnect it first")
	}
	if h.linkedElsewhere(h, c.Onion) {
		return nil, "", http.StatusConflict, ErrSamePC
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	st, code, err := h.pair(ctx, c, phoneName(name))
	if err != nil {
		log.Printf("pair: %v", err)
		h.mu.Lock()
		h.lastErr = err.Error()
		h.mu.Unlock()
		return nil, "", code, err
	}
	log.Printf("paired (device %s)", st.DeviceID)
	go func() { // reach the PC with the phone's own key
		if errors.Is(h.runCheck(h.ctx), errNoAnswer) {
			h.checkSoon()
		}
	}()
	return st, c.Seed, http.StatusOK, nil
}

func phoneName(s string) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > 64 {
		s = string(r[:64])
	}
	if s == "" {
		return "Phone"
	}
	return s
}

func (h *Helper) handleCheck(w http.ResponseWriter, _ *http.Request) {
	if err := h.runCheck(h.ctx); errors.Is(err, errNotPaired) {
		fail(w, http.StatusConflict, "not paired")
		return
	}
	writeJSON(w, http.StatusOK, h.Status())
}

// handleUnpair forgets the pairing: state.bin and tor's client key. (Removing the phone from the PC's
// list is the PC's Remove button.)
func (h *Helper) handleUnpair(w http.ResponseWriter, _ *http.Request) {
	if err := h.Unpair(); err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// Unpair forgets the pairing: state.bin and tor's client key.
func (h *Helper) Unpair() error {
	h.forget() // a check that waits for its turn finds nothing to check
	h.mu.Lock()
	if h.cancelOp != nil {
		h.cancelOp()
	}
	h.mu.Unlock()
	_, done := h.beginOp(h.ctx)
	defer done()
	h.forget() // what the operation in between has set
	if err := os.Remove(h.statePath); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	h.setKey(h, "", "")
	log.Printf("unpaired")
	return nil
}

func (h *Helper) forget() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.st, h.reachable, h.lastErr = nil, false, ""
}

func (h *Helper) handleQuit(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	log.Printf("quit")
	h.Quit()
}

// --- helpers -------------------------------------------------------------

func (h *Helper) state() *State {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.st
}

// peer is the pairing, and whether tor can carry a request now.
func (h *Helper) peer() (*State, bool) {
	socks, progress, _ := h.torState()
	return h.state(), socks != "" && progress >= 100
}

// save writes state.bin, then makes st the pairing.
func (h *Helper) save(st *State) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.saveLocked(st)
}

func (h *Helper) saveLocked(st *State) error {
	if err := writeState(h.statePath, h.seal, st); err != nil {
		return err
	}
	h.st = st
	return nil
}

// beginOp takes the one-operation lock; unpair and quit cancel the operation that holds it.
func (h *Helper) beginOp(parent context.Context) (context.Context, func()) {
	h.opMu.Lock()
	ctx, cancel := context.WithCancel(parent)
	stop := context.AfterFunc(h.ctx, cancel)
	h.mu.Lock()
	h.cancelOp = cancel
	h.mu.Unlock()
	return ctx, func() {
		stop()
		cancel()
		h.mu.Lock()
		h.cancelOp = nil
		h.mu.Unlock()
		h.opMu.Unlock()
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

// --- a computer linked to another (internal/link uses the helper in-process) -------------------------

// ServeSync passes a browser's /v2/... sync request to the PC, as the phone's own /v2 does. The caller
// checks it came from this computer.
func (h *Helper) ServeSync(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if hasDotSegment(p) || (p != "/v2" && !strings.HasPrefix(p, "/v2/")) {
		fail(w, http.StatusNotFound, "not found")
		return
	}
	h.proxy(w, r, func(st *State) string { return "/s/" + st.Token + p }, false)
}

// Call sends one request to the PC as this device, once tor is up; out gets its JSON answer. It tries again
// until ctx ends; an HTTP answer, whatever its status, ends it.
func (h *Helper) Call(ctx context.Context, method, path string, body, out any) (int, error) {
	st := h.state()
	if st == nil {
		return 0, errNotPaired
	}
	if err := h.waitTor(ctx); err != nil {
		return 0, err
	}
	return h.call(ctx, st.Onion, st.Token, method, path, body, out)
}

// AIPath is where ServeAI answers: the PC's model, as an OpenAI-style base path (the secret in it).
func (h *Helper) AIPath() string { return "/link/" + h.secret + "/ai/v1" }

// ServeAI passes a request under AIPath to the PC's model; anything else is not found.
func (h *Helper) ServeAI(w http.ResponseWriter, r *http.Request) {
	rest, ok := h.underSecret(r.URL.Path)
	if !ok || hasDotSegment(r.URL.Path) || !strings.HasPrefix(rest, "/ai/v1/") {
		fail(w, http.StatusNotFound, "not found")
		return
	}
	h.proxy(w, r, func(*State) string { return rest }, true)
}
