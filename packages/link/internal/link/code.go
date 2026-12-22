// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"time"

	"sumo/link/internal/keys"
	"sumo/link/internal/paircode"
)

// codeSession is a typed code for a pairing (paircode): a temporary onion address, readable only with
// the code's client key, that serves the pairing's text once. It lives in memory only: a restart ends it.
type codeSession struct {
	pairing string // Pairing.ID
	keys    paircode.Keys
	srv     *http.Server
	target  string // 127.0.0.1:port, the address's only target
	expires time.Time
	live    bool // its onion is in the running tor (s.mu)
	ended   bool // (s.mu)
}

// codeRequest is /control/pair/code: the whole text of a pairing's QR (sync words included).
type codeRequest struct {
	Text string `json:"text"`
}

// handlePairCode makes a code for a live pairing. The text must be one this helper started (its token
// matches an unused, unexpired pairing, at this PC's address): the address can serve nothing else. A
// second code for the same pairing replaces the first.
func (s *Server) handlePairCode(w http.ResponseWriter, r *http.Request) {
	if s.linked() != nil {
		fail(w, http.StatusConflict, errLinked.Error())
		return
	}
	var req codeRequest
	if err := readJSON(r, &req); err != nil || req.Text == "" || len(req.Text) > 8<<10 {
		fail(w, http.StatusBadRequest, "need the pairing's text")
		return
	}
	u, err := url.Parse(req.Text)
	if err != nil || u.Scheme != "sumo-link" || u.Host != "pair" || u.Query().Get("v") != "1" {
		fail(w, http.StatusBadRequest, "not a pairing's text")
		return
	}
	q := u.Query()
	if seed := q.Get("seed"); seed != "" && !validSeed(seed) {
		fail(w, http.StatusBadRequest, "the pairing's sync key is not 24 words")
		return
	}
	s.mu.Lock()
	now := s.cfg.Now()
	var p *Pairing
	for _, x := range s.st.Pairings {
		if keys.SameHash(q.Get("bt"), x.TokenHash) && now.Before(x.Expires) {
			p = x
		}
	}
	here := s.st.OnionID != "" && q.Get("onion") == s.st.OnionID+".onion"
	t := s.tor
	s.mu.Unlock()
	if p == nil || !here {
		fail(w, http.StatusNotFound, "this pairing has expired or was used. Start a new one")
		return
	}
	if t == nil {
		fail(w, http.StatusServiceUnavailable, "Tor is not running")
		return
	}
	shown := s.newCode()
	code, _ := paircode.Normalize(shown)
	k, err := paircode.Derive(code)
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	cs := &codeSession{pairing: p.ID, keys: k, target: ln.Addr().String(), expires: p.Expires}
	cs.srv = newHTTPServer(paircode.NewPage(k, req.Text, func(bool) { s.endCodeSoon(cs) }))
	go func() { _ = cs.srv.Serve(ln) }()
	if err := s.addCode(t, cs); err != nil {
		_ = cs.srv.Close()
		fail(w, http.StatusServiceUnavailable, "tor: "+err.Error())
		return
	}
	s.mu.Lock()
	if s.codes == nil {
		s.codes = map[string]*codeSession{}
	}
	old := s.codes[p.ID]
	s.codes[p.ID] = cs
	s.mu.Unlock()
	if old != nil {
		s.endCode(old)
	}
	time.AfterFunc(p.Expires.Sub(now), func() { s.endCode(cs) }) // to the second, not at the next sweep
	writeJSON(w, http.StatusOK, map[string]any{"code": shown, "expires": p.Expires.UTC().Format(time.RFC3339)})
}

// handlePairCancel is Close on the settings page: the pairing in the text, and its code, stop working
// now instead of at their expiry. An unknown or used pairing is a 404 and changes nothing.
func (s *Server) handlePairCancel(w http.ResponseWriter, r *http.Request) {
	var req codeRequest
	if err := readJSON(r, &req); err != nil || req.Text == "" || len(req.Text) > 8<<10 {
		fail(w, http.StatusBadRequest, "need the pairing's text")
		return
	}
	u, err := url.Parse(req.Text)
	bt := ""
	if err == nil {
		bt = u.Query().Get("bt")
	}
	s.mu.Lock()
	var gone *Pairing
	kept := s.st.Pairings[:0]
	for _, x := range s.st.Pairings {
		if bt != "" && gone == nil && keys.SameHash(bt, x.TokenHash) {
			gone = x
			continue
		}
		kept = append(kept, x)
	}
	s.st.Pairings = kept
	cs := (*codeSession)(nil)
	if gone != nil {
		cs = s.codes[gone.ID]
		s.save()
	}
	s.mu.Unlock()
	if gone == nil {
		fail(w, http.StatusNotFound, "no such pairing")
		return
	}
	if cs != nil {
		s.endCode(cs)
	}
	if err := s.reconfigure(); err != nil { // the pairing's key leaves the address
		log.Printf("pair cancel: %v", err)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"cancelled": true})
}

// addCode puts a code's address in tor; the address must be the one the code names.
func (s *Server) addCode(t Onions, cs *codeSession) error {
	o, err := t.AddOnion(cs.keys.OnionKey, cs.target, []string{cs.keys.Client.Public})
	if err != nil {
		return err
	}
	if o.ServiceID != cs.keys.OnionID {
		_ = t.DelOnion(o.ServiceID)
		return errAddress
	}
	s.mu.Lock()
	cs.live = !cs.ended
	s.mu.Unlock()
	if cs.ended {
		_ = t.DelOnion(o.ServiceID)
	}
	return nil
}

var errAddress = errors.New("the code's address is not the one tor made")

// endCode takes a code's address down and stops its page.
func (s *Server) endCode(cs *codeSession) {
	s.mu.Lock()
	if s.codes[cs.pairing] == cs {
		delete(s.codes, cs.pairing)
	}
	live, t := cs.live, s.tor
	cs.live, cs.ended = false, true
	delete(s.uploaded, cs.keys.OnionID)
	s.mu.Unlock()
	if live && t != nil {
		if err := t.DelOnion(cs.keys.OnionID); err != nil {
			log.Printf("code address: %v", err)
		}
	}
	_ = cs.srv.Close()
}

// endCodeSoon ends a code after its answer has left (DEL_ONION would cut the circuit it travels on).
func (s *Server) endCodeSoon(cs *codeSession) {
	time.AfterFunc(1500*time.Millisecond, func() { s.endCode(cs) })
}

// endCodes ends the codes whose pairing is gone or expired (all of them when all is true).
func (s *Server) endCodes(all bool) {
	s.mu.Lock()
	now := s.cfg.Now()
	pairings := map[string]bool{}
	for _, p := range s.st.Pairings {
		if now.Before(p.Expires) {
			pairings[p.ID] = true
		}
	}
	var ending []*codeSession
	for _, cs := range s.codes {
		if all || !pairings[cs.pairing] || !now.Before(cs.expires) {
			ending = append(ending, cs)
		}
	}
	s.mu.Unlock()
	for _, cs := range ending {
		s.endCode(cs)
	}
}

// readdCodes puts the live codes' addresses in a new tor.
func (s *Server) readdCodes() {
	s.mu.Lock()
	t := s.tor
	var codes []*codeSession
	for _, cs := range s.codes {
		cs.live = false
		codes = append(codes, cs)
	}
	s.mu.Unlock()
	for _, cs := range codes {
		if t == nil {
			return
		}
		if err := s.addCode(t, cs); err != nil {
			log.Printf("code address: %v", err)
			s.endCode(cs)
		}
	}
}
