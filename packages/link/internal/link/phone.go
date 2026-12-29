// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httputil"
	"strings"
	"time"
	"unicode"

	"sumo/link/internal/keys"
)

// The phone listener. Every route but /link/pair needs a paired phone's token
// (defense in depth on top of Tor's client authorization).
func (s *Server) phoneHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /link/pair", s.handlePair)
	mux.HandleFunc("POST /link/rotate", s.withDevice(s.handleRotate))
	mux.HandleFunc("GET /link/info", s.withDevice(s.handleInfo))
	mux.Handle("/ai/v1/", s.withDevice(s.handleAI))
	// The phone's assistant: the PC's agent, driving the phone's browser (agent.go).
	mux.Handle("/agent/", s.withDevice(s.phonesOnly(s.handleAgent)))
	mux.HandleFunc("GET /link/cdp/next", s.withDevice(s.phonesOnly(s.handleCDPNext)))
	mux.HandleFunc("GET /link/cdp/stream/{id}", s.withDevice(s.phonesOnly(s.handleCDPStream)))
	// A linked computer's sync: its ask, and the answer (computer.go).
	mux.HandleFunc("GET /link/sync", s.withDevice(s.handleLinkSync))
	mux.HandleFunc("POST /link/sync", s.withDevice(s.handleLinkSync))
	// Sync: the device token is in the path (/s/<token>/v2/...), because the
	// Authorization header carries go-sync's own token, and a path is all a
	// browser's sync URL can hold without a patch.
	mux.HandleFunc("/s/{token}/v2/", s.handleSync)
	// No body past phoneBodyMax on any route (a flood must not fill the PC's
	// memory); a chat's own body is held to less (agent.go).
	limited := http.MaxBytesHandler(mux, phoneBodyMax)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.linked() { // never a middle hop (linked.go); its onion is down too
			fail(w, http.StatusServiceUnavailable, errLinked.Error())
			return
		}
		limited.ServeHTTP(w, r)
	})
}

// phoneBodyMax: go-sync takes 10 MB of commits, a model request with a
// picture is a few MB.
const phoneBodyMax = 16 << 20

// handleSync passes /s/<token>/v2/... to the sync server as /v2/....
func (s *Server) handleSync(w http.ResponseWriter, r *http.Request) {
	tok := r.PathValue("token")
	s.deviceByToken(tok, func(w http.ResponseWriter, r *http.Request, d *Device) {
		if !s.maySync(d, r.UserAgent()) {
			fail(w, http.StatusForbidden, "sync with this computer is not approved")
			return
		}
		if s.sync == nil {
			fail(w, http.StatusNotImplemented, "sync is not included in this build")
			return
		}
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		defer context.AfterFunc(s.deviceContext(syncLife(d.ID)), cancel)()
		r2 := r.Clone(ctx)
		r2.URL.Path = strings.TrimPrefix(r.URL.Path, "/s/"+tok)
		r2.URL.RawPath = ""
		s.sync.ServeHTTP(w, r2)
	})(w, r)
}

// withDevice finds the paired phone by its token (Authorization: Bearer).
func (s *Server) withDevice(h func(http.ResponseWriter, *http.Request, *Device)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { s.deviceByToken(bearer(r), h)(w, r) }
}

// deviceByToken finds the paired phone by its token. A token in rotation is the
// phone's new one: its first use finishes the rotation and drops the old key.
func (s *Server) deviceByToken(tok string, h func(http.ResponseWriter, *http.Request, *Device)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		s.mu.Lock()
		var dev *Device
		promoted := false
		for _, d := range s.st.Devices {
			if keys.SameHash(tok, d.TokenHash) {
				dev = d
				break
			}
			if d.NextTokenHash != "" && keys.SameHash(tok, d.NextTokenHash) {
				d.ClientPub, d.TokenHash = d.NextClientPub, d.NextTokenHash
				d.NextClientPub, d.NextTokenHash = "", ""
				d.Rotated = s.cfg.Now()
				dev, promoted = d, true
				break
			}
		}
		if dev != nil {
			// "Last seen" to the minute: sync polls must not rewrite state.json each time.
			now := s.cfg.Now()
			learned := dev.learnKind(r.Header.Get(kindHeader))
			if promoted || learned || now.Sub(dev.LastSeen) >= time.Minute {
				dev.LastSeen = now
				s.save()
			}
		}
		s.mu.Unlock()
		if dev == nil {
			fail(w, http.StatusUnauthorized, "not paired")
			return
		}
		if promoted {
			s.reconfigureSoon()
		}
		// Removing the phone cancels this request, a chat stream included
		//.
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		stop := context.AfterFunc(s.deviceContext(dev.ID), cancel)
		defer stop()
		h(w, r.WithContext(ctx), dev)
	}
}

type pairRequest struct {
	Name      string `json:"name"`
	ClientPub string `json:"client_pub"` // the phone's own x25519 public key, base32
	Token     string `json:"token"`      // the phone's own token (the PC keeps its hash)
}

// handlePair completes a pairing: the QR's one-time token proves the phone
// scanned the code; the phone sends only the public half of its own key.
func (s *Server) handlePair(w http.ResponseWriter, r *http.Request) {
	var req pairRequest
	if err := readJSON(r, &req); err != nil || len(req.Token) < 32 {
		fail(w, http.StatusBadRequest, "need name, client_pub (base32 x25519) and a token of 32+ characters")
		return
	}
	pub, err := keys.CanonicalPublic(req.ClientPub)
	if err != nil {
		fail(w, http.StatusBadRequest, "need name, client_pub (base32 x25519) and a token of 32+ characters")
		return
	}
	tok := bearer(r)
	s.mu.Lock()
	now := s.cfg.Now()
	idx := -1
	for i, p := range s.st.Pairings {
		if keys.SameHash(tok, p.TokenHash) && now.Before(p.Expires) {
			idx = i
			break
		}
	}
	if idx < 0 {
		s.mu.Unlock()
		fail(w, http.StatusUnauthorized, "this pairing code has expired or was already used")
		return
	}
	if s.st.Pairings[idx].Kind == kindComputer && r.Header.Get(kindHeader) == kindPhone {
		s.mu.Unlock() // as a computer it could not use the assistant, and nothing would say why
		fail(w, http.StatusConflict, "this code is for a computer. On this PC, choose Code for a phone")
		return
	}
	d := &Device{ID: keys.Token(8), ClientPub: pub, TokenHash: keys.Hash(req.Token),
		Created: now, Rotated: now, LastSeen: now, Kind: s.st.Pairings[idx].Kind}
	s.st.Pairings = append(s.st.Pairings[:idx], s.st.Pairings[idx+1:]...)
	d.learnKind(r.Header.Get(kindHeader))
	d.Name = deviceName(req.Name, d.Kind)
	s.st.Devices = append(s.st.Devices, d)
	s.save()
	onion := s.st.OnionID
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"device_id": d.ID, "onion": onion + ".onion"})
	s.reconfigureSoon() // add the phone's key, drop the QR's
	s.endCodes(false)   // and the pairing's typed code, if it had one
}

// deviceName is the name the settings page lists: printable characters only
// (no line breaks or right-to-left overrides that could dress one phone up as
// another), at most 64 bytes.
func deviceName(raw, kind string) string {
	name := strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) {
			return r
		}
		return -1
	}, raw)
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 64 {
		if kind == kindComputer {
			return "Computer"
		}
		return "Phone"
	}
	return name
}

// handleRotate starts a key rotation: the phone sends a new public key and a
// new token over the open tunnel; both old and new work until it uses the new.
func (s *Server) handleRotate(w http.ResponseWriter, r *http.Request, d *Device) {
	var req pairRequest
	if err := readJSON(r, &req); err != nil || len(req.Token) < 32 {
		fail(w, http.StatusBadRequest, "need client_pub (base32 x25519) and a token of 32+ characters")
		return
	}
	pub, err := keys.CanonicalPublic(req.ClientPub)
	if err != nil {
		fail(w, http.StatusBadRequest, "need client_pub (base32 x25519) and a token of 32+ characters")
		return
	}
	s.mu.Lock()
	d.NextClientPub, d.NextTokenHash = pub, keys.Hash(req.Token)
	s.save()
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	s.reconfigureSoon()
}

// Info is /link/info: what the phone shows and what it must do.
type Info struct {
	Version   string   `json:"version"`
	Onion     string   `json:"onion"` // the current address: after a reset the phone moves to it
	DeviceID  string   `json:"device_id"`
	RotateDue bool     `json:"rotate_due"`
	AI        string   `json:"ai"` // "ok", "unreachable" or "none"
	Models    []string `json:"models"`
	// SyncChain: the chain this PC serves (its public key, hex; "" for none). A linked computer hands it to
	// its browser with the pairing's seed, which then moves its profile to this chain.
	SyncChain string `json:"sync_chain,omitempty"`
}

func (s *Server) handleInfo(w http.ResponseWriter, r *http.Request, d *Device) {
	s.mu.Lock()
	info := Info{Version: s.cfg.Version, Onion: s.st.OnionID + ".onion", DeviceID: d.ID,
		RotateDue: s.cfg.Now().Sub(d.Rotated) >= s.cfg.RotateAfter, AI: "none", Models: []string{},
		SyncChain: s.st.SyncChain}
	target := s.st.AITarget
	if d.Kind == kindComputer { // its model is the assistant's (computer.go), its chain comes with the approval
		target, info.SyncChain = "", ""
	}
	s.mu.Unlock()
	if target != "" {
		info.AI = "unreachable"
		if models, err := listModels(r.Context(), target); err == nil {
			info.AI, info.Models = "ok", models
		}
	}
	writeJSON(w, http.StatusOK, info)
}

func listModels(ctx context.Context, target string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target+"/models", nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var body struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, err
	}
	out := []string{}
	for _, m := range body.Data {
		out = append(out, m.ID)
	}
	return out, nil
}

// handleAI proxies /ai/v1/* to the model the user picked on the PC, streaming
// (server-sent events pass through as they arrive). The phone's token and
// cookies never reach the model server.
func (s *Server) handleAI(w http.ResponseWriter, r *http.Request, d *Device) {
	if rest := strings.TrimPrefix(r.URL.Path, "/ai/v1"); assistantRoutes[rest] != "" && s.isComputer(d) {
		s.handleAssistant(w, r, rest)
		return
	}
	s.mu.Lock()
	raw := s.st.AITarget
	s.mu.Unlock()
	if raw == "" {
		fail(w, http.StatusServiceUnavailable, "no model is selected for SumoLink on the PC")
		return
	}
	target, err := LocalTarget(raw)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, "the PC's model address is not local")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/ai/v1")
	p := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Scheme, pr.Out.URL.Host = target.Scheme, target.Host
			pr.Out.URL.Path = target.Path + rest
			pr.Out.URL.RawPath = ""
			pr.Out.Host = target.Host
			pr.Out.Header.Del("Authorization")
			pr.Out.Header.Del("Cookie")
		},
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			fail(w, http.StatusBadGateway, "the PC's model server is not responding")
		},
	}
	p.ServeHTTP(w, r)
}
