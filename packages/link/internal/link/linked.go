// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"sumo/link/internal/keys"
)

// A computer linked to others (its "Enter code"): it uses their assistant models through the phone helper's own code
// (internal/phone) run in-process, each link in its own folder and all over one tor. Computer 0 is the only one it can
// sync with: its sync stays its own until its person asks for that computer's and the person there approves
// (link_sync.go). It never lends its browser, and while linked it serves no device of its own, so it is
// never a middle hop: its onion is down and pairing is refused. Its devices' pairings stay on disk and work
// again after the last Unlink.

// LinkGroup carries this computer's links to other ones through one tor, each by its number. cmd/sumo-link makes it
// (Config.NewLinks); this package does not import the phone's.
type LinkGroup interface {
	Open(n int) (LinkHalf, error) // starts the link to computer n, or gives the running one
	Close(n int)                  // ends it and waits; its files stay
	Stop()
}

// LinkHalf is this computer's half that pairs with one other computer: the phone helper (internal/phone).
type LinkHalf interface {
	Status() LinkStatus
	ReadCode(ctx context.Context, code string) (text string, status int, err error)
	Pair(ctx context.Context, text, name string) (status int, err error)
	// Call asks the other computer as this device; out gets its JSON answer. err: no answer came.
	Call(ctx context.Context, method, path string, body, out any) (status int, err error)
	Unpair() error
	ServeSync(w http.ResponseWriter, r *http.Request)
	ServeAI(w http.ResponseWriter, r *http.Request)
	AIPath() string
}

// LinkStatus is what a link reports (no network call).
type LinkStatus struct {
	Paired      bool
	Reachable   bool
	TorProgress int
	Error       string
}

// A linked computer that says nothing for this long is not reachable. A new pairing and tor's own start get longer.
var (
	linkSilentAfter = 20 * time.Second
	linkSlowAfter   = time.Minute
	linkLookEvery   = 5 * time.Second
)

// linkedPC is the running link to one other computer.
type linkedPC struct {
	LinkHalf
	n    int
	end  context.CancelFunc
	runs sync.WaitGroup // what end ends

	mu     sync.Mutex
	since  time.Time     // it answered last, or the wait for it began
	limit  time.Duration // how long that wait may last
	torUp  bool
	silent bool
}

// wait gives the computer a new wait of at most limit.
func (o *linkedPC) wait(limit time.Duration) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.since, o.limit, o.silent = time.Now(), limit, false
}

// look notes whether the computer answers, and gives its state: "connected", "connecting" or "unreachable".
func (o *linkedPC) look() (LinkStatus, string) {
	st := o.Status()
	o.mu.Lock()
	defer o.mu.Unlock()
	now, up := time.Now(), st.TorProgress >= 100
	switch {
	case st.Reachable || (up && !o.torUp):
		o.since, o.limit = now, linkSilentAfter
	case !up && o.torUp:
		o.since, o.limit = now, linkSlowAfter
	}
	o.torUp = up
	o.silent = !st.Reachable && now.Sub(o.since) > o.limit
	switch {
	case st.Reachable:
		return st, "connected"
	case o.silent:
		return st, "unreachable"
	}
	return st, "connecting"
}

func (o *linkedPC) watch(ctx context.Context) {
	for t := time.NewTicker(linkLookEvery); ; {
		select {
		case <-ctx.Done():
			t.Stop()
			return
		case <-t.C:
			o.look()
		}
	}
}

func (s *Server) linkDir() string { return filepath.Join(s.cfg.DataDir, "linked") }

// linkState is the file that keeps the pairing with computer n (phone.Group's own places).
func (s *Server) linkState(n int) string {
	if n == 0 {
		return filepath.Join(s.linkDir(), "state.bin")
	}
	return filepath.Join(s.linkDir(), "pcs", strconv.Itoa(n), "state.bin")
}

// linkKey is the key each link's state.bin is sealed with: a file in this user's own data folder,
// beside state.json, which holds this computer's own onion key.
func linkKey(dataDir string) ([]byte, error) {
	path := filepath.Join(dataDir, "linked.key")
	if b, err := os.ReadFile(path); err == nil {
		if k, err := hex.DecodeString(strings.TrimSpace(string(b))); err == nil && len(k) == 32 {
			return k, nil
		}
		return nil, errors.New("linked.key is damaged")
	}
	k, err := hex.DecodeString(keys.Token(32))
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(path, []byte(hex.EncodeToString(k)), 0o600); err != nil {
		return nil, err
	}
	return k, nil
}

// openLink is the running link to computer n, started if none runs.
func (s *Server) openLink(n int) (*linkedPC, error) {
	s.linkMu.Lock()
	defer s.linkMu.Unlock()
	if o := s.links[n]; o != nil {
		return o, nil
	}
	if s.group == nil {
		if s.cfg.NewLinks == nil {
			return nil, errors.New("this helper cannot link to another computer")
		}
		key, err := linkKey(s.cfg.DataDir)
		if err != nil {
			return nil, err
		}
		s.group = s.cfg.NewLinks(s.linkDir(), key)
	}
	h, err := s.group.Open(n)
	if err != nil {
		return nil, err
	}
	ctx, end := context.WithCancel(context.Background())
	o := &linkedPC{LinkHalf: h, n: n, end: end}
	o.wait(linkSlowAfter)
	if s.links == nil {
		s.links = map[int]*linkedPC{}
	}
	s.links[n] = o
	o.runs.Go(func() { o.watch(ctx) })
	if n == 0 {
		o.runs.Go(func() { s.linkSyncLoop(ctx, h) })
	}
	return o, nil
}

// closeLink ends the link to computer n, if one runs.
func (s *Server) closeLink(n int) {
	s.linkMu.Lock()
	defer s.linkMu.Unlock()
	if o := s.links[n]; o != nil {
		delete(s.links, n)
		o.end()
		s.group.Close(n)
		o.runs.Wait()
	}
}

// linkedPCs are the computers this one is paired with, in order.
func (s *Server) linkedPCs() []*linkedPC {
	s.linkMu.Lock()
	defer s.linkMu.Unlock()
	var all []*linkedPC
	for _, o := range s.links {
		if o.Status().Paired {
			all = append(all, o)
		}
	}
	slices.SortFunc(all, func(a, b *linkedPC) int { return a.n - b.n })
	return all
}

func (s *Server) linkedPC(n int) *linkedPC {
	for _, o := range s.linkedPCs() {
		if o.n == n {
			return o
		}
	}
	return nil
}

// linked: this computer is paired with another one.
func (s *Server) linked() bool { return len(s.linkedPCs()) > 0 }

// StartLink starts the links at launch that this computer had before.
func (s *Server) StartLink() {
	if s.cfg.NewLinks == nil {
		return
	}
	had := []int{0}
	dirs, _ := os.ReadDir(filepath.Join(s.linkDir(), "pcs"))
	for _, d := range dirs {
		if n, err := strconv.Atoi(d.Name()); err == nil && n > 0 {
			had = append(had, n)
		}
	}
	for _, n := range had {
		if _, err := os.Stat(s.linkState(n)); err != nil {
			continue
		}
		if _, err := s.openLink(n); err != nil {
			log.Printf("link: computer %d: %v", n, err)
		}
	}
}

// stopLinks ends every link and their tor.
func (s *Server) stopLinks() {
	s.linkMu.Lock()
	defer s.linkMu.Unlock()
	for _, o := range s.links {
		o.end()
	}
	if s.group != nil {
		s.group.Stop()
	}
	for _, o := range s.links {
		o.runs.Wait()
	}
	s.links, s.group = nil, nil
}

var errLinked = errors.New("this computer is linked to another one and pairs no devices. Unlink it first")

// LinkedView is GET /control/linked.
type LinkedView struct {
	Linked    bool             `json:"linked"`
	Computers []LinkedComputer `json:"computers"`
	Sync      bool             `json:"sync"`                 // this computer's sync goes to computer 0's chain
	SyncState string           `json:"sync_state,omitempty"` // "asking" (not delivered yet), "asked", "on" or ""
	SyncError string           `json:"sync_error,omitempty"`
	// The first of Computers, for an app that knows one.
	Reachable   bool   `json:"reachable"`
	TorProgress int    `json:"tor_progress"`
	Error       string `json:"error,omitempty"`
	AIURL       string `json:"ai_url,omitempty"`
}

// LinkedComputer is one computer this one is linked to.
type LinkedComputer struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`  // "" until its person gives it one
	State       string `json:"state"` // "connected", "connecting" or "unreachable"
	Reachable   bool   `json:"reachable"`
	TorProgress int    `json:"tor_progress"`
	Error       string `json:"error,omitempty"`
	CanSync     bool   `json:"can_sync"`         // the one computer this one can sync with
	AIURL       string `json:"ai_url,omitempty"` // its assistant model, on this computer only
}

func (s *Server) handleLinked(w http.ResponseWriter, _ *http.Request) {
	v := LinkedView{Computers: []LinkedComputer{}}
	for _, o := range s.linkedPCs() {
		st, state := o.look()
		c := LinkedComputer{ID: o.n, State: state, Reachable: st.Reachable, TorProgress: st.TorProgress,
			Error: st.Error, CanSync: o.n == 0}
		s.mu.Lock()
		c.Name = s.st.LinkNames[o.n]
		if s.syncPort != 0 {
			c.AIURL = fmt.Sprintf("http://127.0.0.1:%d%s", s.syncPort, o.AIPath())
		}
		if c.CanSync {
			v.Sync, v.SyncState, v.SyncError = s.st.LinkSync == linkOn, s.st.LinkSync, s.linkSyncErr
		}
		s.mu.Unlock()
		v.Computers = append(v.Computers, c)
	}
	if len(v.Computers) > 0 {
		c := v.Computers[0]
		v.Linked, v.Reachable, v.TorProgress, v.Error, v.AIURL = true, c.Reachable, c.TorProgress, c.Error, c.AIURL
	}
	writeJSON(w, http.StatusOK, v)
}

// handleLink links this computer to the one showing the code, beside those it is linked to: it reads that computer's
// pairing and pairs with it. A wrong, used or expired code changes nothing here.
func (s *Server) handleLink(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if err := readJSON(r, &req); err != nil || req.Code == "" {
		fail(w, http.StatusBadRequest, "need the code")
		return
	}
	s.mu.Lock()
	busy := s.linking
	s.linking = true
	s.mu.Unlock()
	if busy {
		fail(w, http.StatusConflict, "this computer is already linking. Wait for it to finish")
		return
	}
	defer func() {
		s.mu.Lock()
		s.linking = false
		s.mu.Unlock()
	}()
	n := 0
	for s.linkedPC(n) != nil {
		n++
	}
	h, err := s.openLink(n)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	defer func() {
		if !h.Status().Paired {
			s.closeLink(n)
		}
	}()
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Minute)
	defer cancel()
	text, code, err := h.ReadCode(ctx, req.Code)
	if err != nil {
		fail(w, code, err.Error())
		return
	}
	u, _ := url.Parse(text)
	s.mu.Lock()
	own := s.st.OnionID != "" && strings.TrimSuffix(u.Query().Get("onion"), ".onion") == s.st.OnionID
	s.mu.Unlock()
	if own {
		fail(w, http.StatusBadRequest, "this is this computer's own code. Type it on the other computer")
		return
	}
	name, _ := os.Hostname()
	if name == "" {
		name = "Computer"
	}
	if code, err := h.Pair(ctx, text, name); err != nil {
		fail(w, code, err.Error())
		return
	}
	h.wait(linkSlowAfter)
	s.forgetLink(n) // a new pairing starts with no sync and no name
	s.endCodes(true)
	if err := s.reconfigure(); err != nil { // this computer's onion goes down: no device reaches it now
		log.Printf("link: %v", err)
	}
	log.Printf("linked to another computer")
	writeJSON(w, http.StatusOK, map[string]any{"linked": true, "id": n})
}

// forgetLink drops what this computer keeps about computer n besides the pairing: its name, and the sync with it.
func (s *Server) forgetLink(n int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.st.LinkNames, n)
	if n == 0 {
		s.endLinkSync()
		s.st.LinkSyncEnd = false
	}
	s.save()
}

// linkByID is the linked computer a request names; an app that knows one names none.
func (s *Server) linkByID(w http.ResponseWriter, r *http.Request) *linkedPC {
	id := r.PathValue("id")
	for _, o := range s.linkedPCs() {
		if id == "" || id == strconv.Itoa(o.n) {
			return o
		}
	}
	fail(w, http.StatusNotFound, "this computer is not linked to that one")
	return nil
}

// handleNameLinked gives a linked computer its name here; an empty one takes it away.
func (s *Server) handleNameLinked(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name *string `json:"name"`
	}
	if err := readJSON(r, &req); err != nil || req.Name == nil {
		fail(w, http.StatusBadRequest, "need the name")
		return
	}
	o := s.linkByID(w, r)
	if o == nil {
		return
	}
	name := []rune(strings.TrimSpace(*req.Name))
	name = name[:min(len(name), 64)]
	s.mu.Lock()
	delete(s.st.LinkNames, o.n)
	if len(name) > 0 {
		if s.st.LinkNames == nil {
			s.st.LinkNames = map[int]string{}
		}
		s.st.LinkNames[o.n] = string(name)
	}
	s.save()
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"name": string(name)})
}

// handleUnlink forgets one other computer; after the last one this computer's own onion and devices come back. The
// other computer drops this one with its Remove button, as for a phone.
func (s *Server) handleUnlink(w http.ResponseWriter, r *http.Request) {
	o := s.linkByID(w, r)
	if o == nil {
		return
	}
	if err := o.Unpair(); err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.closeLink(o.n)
	s.forgetLink(o.n)
	still := s.linked()
	if !still {
		s.stopLinks()
	}
	if err := s.reconfigure(); err != nil {
		log.Printf("unlink: %v", err)
	}
	log.Printf("unlinked")
	writeJSON(w, http.StatusOK, map[string]bool{"linked": still})
}

// linkHandoff is computer 0's chain and seed while linked with sync, else ok false.
func (s *Server) linkHandoff() (chain, seed string, ok bool) {
	if s.linkedPC(0) == nil {
		return "", "", false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.st.LinkChain, s.st.LinkSeed, s.st.LinkSync == linkOn
}

// localHandler serves the sync listener: this computer's own sync; while linked, the other computers'
// assistant models too, and computer 0's sync once approved, for requests addressed to this listener itself.
func (s *Server) localHandler() http.Handler {
	own := http.MaxBytesHandler(s.sync, phoneBodyMax)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pcs := s.linkedPCs()
		if len(pcs) == 0 {
			own.ServeHTTP(w, r)
			return
		}
		s.mu.Lock()
		port, withSync := s.syncPort, s.st.LinkSync == linkOn
		s.mu.Unlock()
		if r.Host != fmt.Sprintf("127.0.0.1:%d", port) && r.Host != fmt.Sprintf("localhost:%d", port) {
			fail(w, http.StatusForbidden, "wrong Host") // a page reached through DNS rebinding
			return
		}
		switch {
		case strings.HasPrefix(r.URL.Path, "/link/"):
			for _, o := range pcs {
				if strings.HasPrefix(r.URL.Path, o.AIPath()+"/") {
					o.ServeAI(w, r)
					return
				}
			}
			fail(w, http.StatusNotFound, "not found")
		case withSync && pcs[0].n == 0:
			seen := &statusWriter{ResponseWriter: w}
			pcs[0].ServeSync(seen, r)
			if seen.code == http.StatusForbidden || seen.code == http.StatusUnauthorized {
				s.checkLinkSyncSoon() // turned off there, or its chain changed
			}
		default:
			own.ServeHTTP(w, r)
		}
	})
}
