// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"net/http"
	"net/url"
	"strings"
	"time"

	"sumo/link/internal/keys"
)

// The control listener: the browser only (its token is in control.json, in
// the user's own data folder). Never reachable through the onion.
func (s *Server) controlHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /control/status", s.handleStatus)
	mux.HandleFunc("POST /control/pair/start", s.handlePairStart)
	mux.HandleFunc("POST /control/pair/code", s.handlePairCode)
	mux.HandleFunc("POST /control/pair/cancel", s.handlePairCancel)
	mux.HandleFunc("GET /control/linked", s.handleLinked)
	mux.HandleFunc("POST /control/linked", s.handleLink)
	mux.HandleFunc("DELETE /control/linked", s.handleUnlink)
	mux.HandleFunc("DELETE /control/linked/{id}", s.handleUnlink)
	mux.HandleFunc("POST /control/linked/{id}", s.handleNameLinked)
	mux.HandleFunc("POST /control/linked/sync", s.handleLinkedSync)
	mux.HandleFunc("GET /control/devices", s.handleDevices)
	mux.HandleFunc("DELETE /control/devices/{id}", s.handleRemoveDevice)
	mux.HandleFunc("POST /control/devices/{id}/sync", s.handleDeviceSync)
	mux.HandleFunc("POST /control/reset-address", s.handleResetAddress)
	mux.HandleFunc("POST /control/sync-chain", s.handleSyncChain)
	mux.HandleFunc("POST /control/reset-encryption", s.handleResetEncryption)
	mux.HandleFunc("GET /control/sync-handoff", s.handleSyncHandoff)
	mux.HandleFunc("POST /control/ai-target", s.handleAITarget)
	mux.HandleFunc("POST /control/agent-target", s.handleAgentTarget)
	mux.HandleFunc("POST /control/shutdown", s.handleShutdown)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !keys.SameHash(bearer(r), keys.Hash(s.controlToken)) {
			fail(w, http.StatusUnauthorized, "control token")
			return
		}
		mux.ServeHTTP(w, r)
	})
}

// Status is /control/status.
type Status struct {
	Running   bool   `json:"running"`
	Version   string `json:"version"`
	Bootstrap int    `json:"bootstrap"` // tor's %
	Onion     string `json:"onion"`     // "" until the first pairing
	Reachable bool   `json:"reachable"` // the descriptor is published
	Devices   int    `json:"devices"`
	AITarget  string `json:"ai_target"`
	// The PC's agent server, for the phone's assistant ("" until the desktop sets it).
	AgentTarget string `json:"agent_target"`
	// AgentProven: the server there proved it holds agent_key just now; false
	// tells the desktop to give its server the key again (it restarted).
	AgentProven bool   `json:"agent_proven"`
	TorError    string `json:"tor_error,omitempty"`
	Sync        string `json:"sync"`                // "off" (not in this build), "no-chain", "on"
	Linked      bool   `json:"linked"`              // linked to another computer: it pairs no devices (linked.go)
	SyncPort    int    `json:"sync_port,omitempty"` // the desktop's sync URL: http://127.0.0.1:<sync_port>/v2
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	linked := s.linked()
	s.mu.Lock()
	st := Status{Running: true, Version: s.cfg.Version, Devices: len(s.st.Devices),
		AITarget: s.st.AITarget, AgentTarget: s.st.AgentTarget, TorError: s.torErr, Linked: linked}
	if s.st.OnionID != "" {
		st.Onion = s.st.OnionID + ".onion"
	}
	st.Reachable = s.st.OnionID != "" && s.uploaded[s.st.OnionID]
	switch {
	case s.sync == nil:
		st.Sync = "off"
	case s.st.SyncChain == "":
		st.Sync, st.SyncPort = "no-chain", s.syncPort
	default:
		st.Sync, st.SyncPort = "on", s.syncPort
	}
	t, key, launchKey := s.tor, s.agentKey, s.launchKey
	s.mu.Unlock()
	if t != nil {
		if n, err := t.Bootstrap(); err == nil {
			st.Bootstrap = n
		}
	}
	if target, err := LocalTarget(st.AgentTarget); err == nil && st.AgentTarget != "" {
		st.AgentProven = proveAgent(r.Context(), target, key, launchKey) == nil
	}
	writeJSON(w, http.StatusOK, st)
}

// PairPayload builds the QR text. Shown only on the PC
// screen: one-time bootstrap key and token, never the phone's lasting keys.
func PairPayload(onion, bootstrapPriv, token string) string {
	q := url.Values{}
	q.Set("v", "1")
	q.Set("onion", onion)
	q.Set("bk", bootstrapPriv)
	q.Set("bt", token)
	return "sumo-link://pair?" + q.Encode()
}

// handlePairStart starts a pairing. {"kind": "computer"} makes it one for a computer: whatever pairs with it
// is held to a computer's rules, also a helper too old to say what it is.
func (s *Server) handlePairStart(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind string `json:"kind"`
	}
	_ = readJSON(r, &req) // older assistants send no body
	if req.Kind != "" && req.Kind != kindPhone && req.Kind != kindComputer {
		fail(w, http.StatusBadRequest, "kind must be phone or computer")
		return
	}
	if s.linked() {
		fail(w, http.StatusConflict, errLinked.Error())
		return
	}
	kp, err := keys.NewX25519()
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	tok := keys.Token(32)
	s.mu.Lock()
	exp := s.cfg.Now().Add(s.cfg.PairTTL)
	s.st.Pairings = append(s.st.Pairings, &Pairing{ID: keys.Token(8), ClientPub: kp.Public,
		TokenHash: keys.Hash(tok), Expires: exp, Kind: req.Kind})
	s.mu.Unlock()
	if err := s.reconfigure(); err != nil {
		fail(w, http.StatusServiceUnavailable, "tor: "+err.Error())
		return
	}
	s.mu.Lock()
	onion := s.st.OnionID + ".onion"
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"payload": PairPayload(onion, kp.Private, tok), "expires": exp.UTC().Format(time.RFC3339),
	})
}

// DeviceView is a paired phone as the settings page lists it.
type DeviceView struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Created  time.Time `json:"created"`
	LastSeen time.Time `json:"last_seen"`
	Kind     string    `json:"kind,omitempty"`
	Sync     string    `json:"sync,omitempty"` // a computer's: "", "asked" or "approved"
}

func (s *Server) handleDevices(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	out := []DeviceView{}
	for _, d := range s.st.Devices {
		out = append(out, DeviceView{ID: d.ID, Name: d.Name, Created: d.Created, LastSeen: d.LastSeen,
			Kind: d.Kind, Sync: d.Sync})
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, out)
}

// handleRemoveDevice revokes a phone: its key leaves the onion service at once
// (new descriptor, new introduction points) and its token stops working.
func (s *Server) handleRemoveDevice(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.mu.Lock()
	found := false
	kept := s.st.Devices[:0]
	for _, d := range s.st.Devices {
		if d.ID == id {
			found = true
			continue
		}
		kept = append(kept, d)
	}
	s.st.Devices = kept
	s.mu.Unlock()
	if !found {
		fail(w, http.StatusNotFound, "no such device")
		return
	}
	s.revokeDevice(id) // its open chats and browser streams end now
	s.revokeDevice(syncLife(id))
	s.dropHub(id)
	if err := s.reconfigure(); err != nil {
		fail(w, http.StatusServiceUnavailable, "removed; tor: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// handleResetAddress makes a new onion address. Paired phones learn it from
// /link/info over the old one, which answers for OldAddressFor.
func (s *Server) handleResetAddress(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	if s.st.OnionKey == "" {
		s.mu.Unlock()
		fail(w, http.StatusConflict, "no address yet: pair a phone first")
		return
	}
	s.st.PrevOnionKey, s.st.PrevOnionID = s.st.OnionKey, s.st.OnionID
	s.st.PrevUntil = s.cfg.Now().Add(s.cfg.OldAddressFor)
	s.st.OnionKey, s.st.OnionID = "", ""
	s.mu.Unlock()
	if err := s.reconfigure(); err != nil {
		fail(w, http.StatusServiceUnavailable, "tor: "+err.Error())
		return
	}
	s.mu.Lock()
	onion := s.st.OnionID
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"onion": onion + ".onion"})
}

type chainRequest struct {
	ChainID string `json:"chain_id"` // the chain's Ed25519 public key, hex (go-sync's client ID)
	// Seed: the chain's 24 words, given out by sync-handoff (this PC's other
	// profiles; after a reset, the devices still on the old chain).
	Seed string `json:"seed,omitempty"`
}

// validSeed: 24 lowercase words (BIP39's alphabet); the browser checks the rest.
func validSeed(seed string) bool {
	words := strings.Fields(seed)
	if len(words) != 24 || len(seed) > 24*9 {
		return false
	}
	for _, w := range words {
		for _, c := range w {
			if c < 'a' || c > 'z' {
				return false
			}
		}
	}
	return true
}

func validChainID(id string) bool {
	if len(id) != 64 {
		return false
	}
	for _, c := range id {
		if !strings.ContainsRune("0123456789abcdef", c) {
			return false
		}
	}
	return true
}

func (s *Server) readChain(w http.ResponseWriter, r *http.Request) (string, bool) {
	req, ok := s.readChainRequest(w, r)
	return req.ChainID, ok
}

// readChainRequest checks the body; ChainID comes back lowercased.
func (s *Server) readChainRequest(w http.ResponseWriter, r *http.Request) (chainRequest, bool) {
	if s.sync == nil {
		fail(w, http.StatusNotImplemented, "sync is not included in this build")
		return chainRequest{}, false
	}
	var req chainRequest
	if err := readJSON(r, &req); err != nil {
		fail(w, http.StatusBadRequest, "bad request")
		return chainRequest{}, false
	}
	req.ChainID = strings.ToLower(strings.TrimSpace(req.ChainID))
	if !validChainID(req.ChainID) {
		fail(w, http.StatusBadRequest, "chain_id must be 64 hex characters")
		return chainRequest{}, false
	}
	req.Seed = strings.Join(strings.Fields(req.Seed), " ")
	if req.Seed != "" && !validSeed(req.Seed) {
		fail(w, http.StatusBadRequest, "seed must be 24 words")
		return chainRequest{}, false
	}
	return req, true
}

// handleSyncChain sets the one chain this PC serves (the browser, when the
// Link is turned on and its sync chain exists). Setting the same chain again
// is fine; a different one needs reset-encryption, which clears the old.
func (s *Server) handleSyncChain(w http.ResponseWriter, r *http.Request) {
	req, ok := s.readChainRequest(w, r)
	if !ok {
		return
	}
	id := req.ChainID
	s.mu.Lock()
	if id == s.st.LinkLeave || (id == s.st.LinkChain && s.st.LinkSync == linkOn) {
		s.mu.Unlock()
		fail(w, http.StatusConflict, "this is another computer's sync chain")
		return
	}
	cur := s.st.SyncChain
	if cur == "" || (cur == id && s.st.SyncSeed == "" && req.Seed != "") {
		s.st.SyncChain = id
		s.st.SyncSeed = req.Seed
		s.save()
	}
	s.mu.Unlock()
	if cur != "" && cur != id {
		fail(w, http.StatusConflict, "another chain is set: use reset-encryption")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"chain_id": id})
}

// handleResetEncryption moves to a new chain ("Remove and reset encryption"):
// everything stored for the old one is deleted, so old copies can't be read
// with the old seed; each device uploads again under the new one.
// With seed, the devices still on the old chain get the new one from
// sync-handoff (the browser's other profiles; phones at their next connect).
func (s *Server) handleResetEncryption(w http.ResponseWriter, r *http.Request) {
	req, ok := s.readChainRequest(w, r)
	if !ok {
		return
	}
	id := req.ChainID
	s.mu.Lock()
	old := s.st.SyncChain
	s.st.SyncChain = id
	s.st.SyncSeed = req.Seed
	s.save()
	s.mu.Unlock()
	if old != "" && old != id {
		if err := s.sync.ClearChain(r.Context(), old); err != nil {
			fail(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "chain_id": id, "cleared": old != "" && old != id})
}

// handleSyncHandoff gives the chain this PC serves and its seed, if the
// browser gave one: another profile joins with it, and a profile whose sync is
// refused (still on the old chain after a reset) moves to it with no typing. "leave": a profile still on that
// chain (another computer's, whose sync ended here) leaves it.
func (s *Server) handleSyncHandoff(w http.ResponseWriter, r *http.Request) {
	if chain, seed, ok := s.linkHandoff(); ok { // linked: computer 0's chain (linked.go)
		writeJSON(w, http.StatusOK, map[string]string{"chain_id": chain, "seed": seed})
		return
	}
	s.mu.Lock()
	out := map[string]string{"chain_id": s.st.SyncChain, "seed": s.st.SyncSeed}
	if s.st.LinkLeave != "" {
		out["leave"] = s.st.LinkLeave
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleAITarget(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL string `json:"url"`
	}
	if err := readJSON(r, &req); err != nil {
		fail(w, http.StatusBadRequest, "need url")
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
	s.st.AITarget = target
	s.save()
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"ai_target": target})
}

func (s *Server) handleShutdown(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	go s.Shutdown()
}
