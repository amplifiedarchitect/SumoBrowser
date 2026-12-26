// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package link is Sumo Link: the phone reaches the user's own PC through a
// Tor onion service with client authorization.
// Two listeners, both on 127.0.0.1: the phone listener (the onion's target)
// and the control listener (the browser only, never behind the onion).
package link

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"sumo/link/internal/keys"
	"sumo/link/internal/paircode"
	"sumo/link/internal/tor"
)

// Onions is the part of tor's control port the server uses (a fake in tests).
type Onions interface {
	AddOnion(key, target string, clientKeys []string) (tor.Onion, error)
	DelOnion(serviceID string) error
	Bootstrap() (int, error)
}

// Config for a Server.
type Config struct {
	DataDir       string
	Version       string
	RotateAfter   time.Duration // phone key age that asks the phone to rotate (30 days)
	OldAddressFor time.Duration // how long the old address answers after a reset (7 days)
	PairTTL       time.Duration // an unused QR expires (10 minutes)
	// NewLink makes the half that links this computer to another one (linked.go), in dir, its state
	// sealed with key; nil: this helper cannot link.
	NewLink func(dir string, key []byte) (LinkHalf, error)
	Now     func() time.Time
}

// SyncBackend is the sync server (internal/syncsrv): it serves /v2/... and can
// clear a chain.
type SyncBackend interface {
	http.Handler
	ClearChain(ctx context.Context, chainID string) error
	Sweep(now time.Time)
}

// Server is one Sumo Link instance.
type Server struct {
	cfg          Config
	statePath    string
	controlToken string
	// agentKey: what the PC's agent server proves itself with (agent.go
	// proveAgent). Like the control token, made at each start and never on
	// disk; the desktop gives it to its server again when status says
	// agent_proven: false.
	agentKey string
	// launchKey: the key Sumo's agent server takes on every request; the browser makes it at each launch and the desktop's
	// extension gives it here with the agent target. Never on disk.
	launchKey string

	mu        sync.Mutex
	st        *State
	tor       Onions
	phonePort int
	live      []string                // service ids now added to tor
	codes     map[string]*codeSession // pairing id -> its typed code (code.go)
	newCode   func() string           // paircode.New; tests give a known code
	uploaded  map[string]bool         // HS_DESC UPLOADED seen since the last add
	torErr    string

	hubs map[string]*cdpHub // device id -> its browser's local CDP port (agent.go)
	// lives: device id -> a context that ends when the phone is removed; every
	// request and stream of that phone runs under it.
	lives map[string]deviceLife

	sync     SyncBackend // nil: no sync in this build (AttachSync)
	syncPort int

	// link: this computer's half that is paired with another computer, while it runs (linked.go).
	linkMu  sync.Mutex
	link    LinkHalf
	linking bool // a link by code is under way (s.mu): one at a time
	// linkSyncErr is why asking for sync got no answer (s.mu); linkSyncKick wakes the loop that asks.
	linkSyncErr  string
	linkSyncKick chan struct{}

	phone, control, syncSrv *http.Server
	stop                    chan struct{}
	stopOnce                sync.Once
}

// New loads the state in cfg.DataDir.
func New(cfg Config) (*Server, error) {
	if cfg.RotateAfter == 0 {
		cfg.RotateAfter = 30 * 24 * time.Hour
	}
	if cfg.OldAddressFor == 0 {
		cfg.OldAddressFor = 7 * 24 * time.Hour
	}
	if cfg.PairTTL == 0 {
		cfg.PairTTL = 10 * time.Minute
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return nil, err
	}
	// control.json, state.json (the onion key, the sync seed) and tor's cookie
	// live here: this user only, wherever the profile is (on a second drive
	// the folder can inherit "Authenticated Users: Modify").
	if err := restrictDir(cfg.DataDir); err != nil {
		return nil, fmt.Errorf("lock down %s: %w", cfg.DataDir, err)
	}
	s := &Server{cfg: cfg, statePath: filepath.Join(cfg.DataDir, "state.json"),
		controlToken: keys.Token(32), agentKey: keys.Token(32), uploaded: map[string]bool{}, stop: make(chan struct{}),
		linkSyncKick: make(chan struct{}, 1)}
	s.newCode = paircode.New
	st, err := loadState(s.statePath)
	if err != nil {
		return nil, fmt.Errorf("state.json: %w", err)
	}
	s.st = st
	if st.LinkSync == "" && st.LinkSeed != "" { // linked by a helper that took sync without approval
		s.endLinkSync()
		s.save()
	}
	return s, nil
}

// ControlInfo is control.json: how the browser finds the control API.
type ControlInfo struct {
	Port      int    `json:"port"`
	Token     string `json:"token"`
	PhonePort int    `json:"phone_port"`
	SyncPort  int    `json:"sync_port,omitempty"` // the desktop's sync: http://127.0.0.1:<sync_port>/v2
	PID       int    `json:"pid"`
	Version   string `json:"version"`
}

// ControlFile is where control.json lives.
func ControlFile(dataDir string) string { return filepath.Join(dataDir, "control.json") }

// Listen opens both listeners on 127.0.0.1 and writes control.json.
func (s *Server) Listen() error {
	pl, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	cl, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		pl.Close()
		return err
	}
	// The desktop's own sync listener: never behind the onion (tor forwards only
	// to the phone listener), so it needs no device token; go-sync's chain
	// signature and the one-chain rule still apply.
	var sl net.Listener
	if s.sync != nil {
		if sl, err = listenSyncPort(s.cfg.DataDir); err != nil {
			pl.Close()
			cl.Close()
			return err
		}
	}
	s.mu.Lock()
	s.phonePort = pl.Addr().(*net.TCPAddr).Port
	if sl != nil {
		s.syncPort = sl.Addr().(*net.TCPAddr).Port
	}
	s.mu.Unlock()
	s.phone = newHTTPServer(s.phoneHandler())
	s.control = newHTTPServer(s.controlHandler())
	go func() { _ = s.phone.Serve(pl) }()
	go func() { _ = s.control.Serve(cl) }()
	if sl != nil {
		s.syncSrv = newHTTPServer(s.localHandler())
		go func() { _ = s.syncSrv.Serve(sl) }()
	}
	return saveFile(ControlFile(s.cfg.DataDir), ControlInfo{
		Port: cl.Addr().(*net.TCPAddr).Port, Token: s.controlToken, PhonePort: s.phonePort,
		SyncPort: s.syncPort, PID: os.Getpid(), Version: s.cfg.Version,
	})
}

// newHTTPServer: slow or idle connections are dropped (a flood of them must
// not pile up). No write timeout: chat streams and long polls run for minutes.
func newHTTPServer(h http.Handler) *http.Server {
	return &http.Server{Handler: h, ReadHeaderTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute,
		MaxHeaderBytes: 64 << 10}
}

// deviceLife is one paired phone's context: cancelled when it is removed.
type deviceLife struct {
	ctx    context.Context
	cancel context.CancelFunc
}

// deviceContext is the phone's context, made on its first request.
func (s *Server) deviceContext(id string) context.Context {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.lives == nil {
		s.lives = map[string]deviceLife{}
	}
	l, ok := s.lives[id]
	if !ok {
		ctx, cancel := context.WithCancel(context.Background())
		l = deviceLife{ctx, cancel}
		s.lives[id] = l
	}
	return l.ctx
}

// revokeDevice ends every request and stream of a removed phone at once.
func (s *Server) revokeDevice(id string) {
	s.mu.Lock()
	l, ok := s.lives[id]
	delete(s.lives, id)
	s.mu.Unlock()
	if ok {
		l.cancel()
	}
}

// AttachSync adds the sync server (before Listen).
func (s *Server) AttachSync(b SyncBackend) { s.sync = b }

// SyncChain is the one sync chain this PC serves ("" until the browser sets it).
func (s *Server) SyncChain() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.st.SyncChain
}

// SetTor gives the server a (new) tor and re-adds the onion services.
func (s *Server) SetTor(o Onions) error {
	s.mu.Lock()
	s.tor = o
	s.live = nil // a new tor has none of ours
	s.mu.Unlock()
	err := s.reconfigure()
	s.readdCodes()
	return err
}

// OnTorEvent takes tor's async events (HS_DESC UPLOADED marks reachability).
func (s *Server) OnTorEvent(line string) {
	f := strings.Fields(line)
	if len(f) >= 3 && f[0] == "HS_DESC" && f[1] == "UPLOADED" {
		s.mu.Lock()
		s.uploaded[f[2]] = true
		s.mu.Unlock()
	}
}

// Done is closed after Shutdown.
func (s *Server) Done() <-chan struct{} { return s.stop }

// Shutdown stops serving and removes control.json.
func (s *Server) Shutdown() {
	s.stopOnce.Do(func() {
		s.endCodes(true)
		s.stopLink()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if s.phone != nil {
			_ = s.phone.Shutdown(ctx)
			_ = s.control.Shutdown(ctx)
		}
		if s.syncSrv != nil {
			_ = s.syncSrv.Shutdown(ctx)
		}
		_ = os.Remove(ControlFile(s.cfg.DataDir))
		close(s.stop)
	})
}

// Sweep drops expired QR keys and the old address once its time is over.
// main calls it every minute.
func (s *Server) Sweep() {
	if s.sync != nil {
		s.sync.Sweep(s.cfg.Now()) // expired history, hourly
	}
	s.mu.Lock()
	now := s.cfg.Now()
	changed := false
	kept := s.st.Pairings[:0]
	for _, p := range s.st.Pairings {
		if now.Before(p.Expires) {
			kept = append(kept, p)
		} else {
			changed = true
		}
	}
	s.st.Pairings = kept
	if s.st.PrevOnionKey != "" && !now.Before(s.st.PrevUntil) {
		s.st.PrevOnionKey, s.st.PrevOnionID, s.st.PrevUntil = "", "", time.Time{}
		changed = true
	}
	s.mu.Unlock()
	s.endCodes(false)
	if changed {
		if err := s.reconfigure(); err != nil {
			log.Printf("sweep: %v", err)
		}
	}
}

// reconfigure makes tor's onion services match the state: the current address
// (and the old one during its 7 days), readable by every paired phone's key,
// every key in rotation and every live QR key. DEL_ONION + ADD_ONION gives a
// new descriptor and new introduction points, so a removed key cannot use a
// descriptor it cached. No key at all: no service.
func (s *Server) reconfigure() error {
	linked := s.linked() != nil
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tor == nil {
		return errors.New("Tor is not running")
	}
	for _, id := range s.live {
		if err := s.tor.DelOnion(id); err != nil {
			log.Printf("DEL_ONION %s: %v", id, err)
		}
		delete(s.uploaded, id)
	}
	s.live = nil
	if linked { // linked to another computer: no device reaches this one (linked.go)
		return saveFile(s.statePath, s.st)
	}
	var clients []string
	add := func(pub string) {
		// Only a well-formed key reaches tor, in its one canonical form (an
		// older state.json may hold a phone's key as it was sent).
		if k, err := keys.CanonicalPublic(pub); err == nil {
			clients = append(clients, k)
		} else if pub != "" {
			log.Printf("onion: a client key is not well formed; left out")
		}
	}
	for _, d := range s.st.Devices {
		add(d.ClientPub)
		add(d.NextClientPub)
	}
	now := s.cfg.Now()
	for _, p := range s.st.Pairings {
		if now.Before(p.Expires) {
			add(p.ClientPub)
		}
	}
	if len(clients) == 0 {
		return saveFile(s.statePath, s.st)
	}
	target := fmt.Sprintf("127.0.0.1:%d", s.phonePort)
	o, err := s.tor.AddOnion(s.st.OnionKey, target, clients)
	if err != nil {
		s.torErr = err.Error()
		return err
	}
	if o.PrivateKey != "" {
		s.st.OnionKey = o.PrivateKey
	}
	s.st.OnionID = o.ServiceID
	s.live = append(s.live, o.ServiceID)
	if s.st.PrevOnionKey != "" && now.Before(s.st.PrevUntil) {
		p, err := s.tor.AddOnion(s.st.PrevOnionKey, target, clients)
		if err != nil {
			log.Printf("old address: %v", err)
		} else {
			s.live = append(s.live, p.ServiceID)
		}
	}
	s.torErr = ""
	return saveFile(s.statePath, s.st)
}

// reconfigureSoon runs reconfigure after the reply to the phone has left:
// DEL_ONION would cut the circuit the reply travels on.
func (s *Server) reconfigureSoon() {
	time.AfterFunc(1500*time.Millisecond, func() {
		if err := s.reconfigure(); err != nil {
			log.Printf("reconfigure: %v", err)
		}
	})
}

func (s *Server) save() {
	if err := saveFile(s.statePath, s.st); err != nil {
		log.Printf("state.json: %v", err)
	}
}

// --- helpers -------------------------------------------------------------

func bearer(r *http.Request) string {
	v, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return ""
	}
	return strings.TrimSpace(v)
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

func readJSON(r *http.Request, v any) error {
	return json.NewDecoder(http.MaxBytesReader(nil, r.Body, 64<<10)).Decode(v)
}

// LocalTarget accepts only http(s) URLs on this machine (the AI proxy's
// targets: the user's own llama.cpp, Ollama, LM Studio or Strata).
func LocalTarget(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil, err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, errors.New("only http or https")
	}
	switch strings.ToLower(u.Hostname()) {
	case "127.0.0.1", "localhost", "::1":
	default:
		return nil, errors.New("only 127.0.0.1 or localhost")
	}
	if u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return nil, errors.New("no user, query or fragment")
	}
	u.Path = strings.TrimRight(u.Path, "/")
	return u, nil
}

// listenSyncPort opens the desktop's sync listener on the port it had last time
// (saved in <data>/sync_port), so the browser's sync URL stays the same across
// restarts; a new port only when that one is taken.
func listenSyncPort(dataDir string) (net.Listener, error) {
	path := filepath.Join(dataDir, "sync_port")
	if b, err := os.ReadFile(path); err == nil {
		if port, err := strconv.Atoi(strings.TrimSpace(string(b))); err == nil && port > 0 && port < 65536 {
			if l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port)); err == nil {
				return l, nil
			}
		}
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	_ = os.WriteFile(path, []byte(strconv.Itoa(l.Addr().(*net.TCPAddr).Port)), 0o600)
	return l, nil
}
