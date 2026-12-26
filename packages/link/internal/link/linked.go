// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"sumo/link/internal/keys"
)

// A computer linked to another one (its "Enter code"): it uses that computer's assistant model through the
// phone helper's own code (internal/phone) run in-process, in its own folder with its own tor. Its sync
// stays its own until its person asks for the other computer's and the person there approves
// (link_sync.go). It never lends its browser, and while linked it serves no device of its own, so it is
// never a middle hop: its onion is down and pairing is refused. Its devices' pairings stay on disk and work
// again after Unlink.

// LinkHalf is this computer's half that pairs with another computer: the phone helper (internal/phone)
// run in-process. cmd/sumo-link makes it (Config.NewLink); this package does not import the phone's.
type LinkHalf interface {
	Run(ln net.Listener) error
	Quit()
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

// LinkStatus is what the linked half reports (no network call).
type LinkStatus struct {
	Paired      bool
	Reachable   bool
	TorProgress int
	Error       string
}

func (s *Server) linkDir() string { return filepath.Join(s.cfg.DataDir, "linked") }

// linkKey is the key the linked half's state.bin is sealed with: a file in this user's own data folder,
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

// linkHelper is the running linked half; start makes one if none runs.
func (s *Server) linkHelper(start bool) (LinkHalf, error) {
	s.linkMu.Lock()
	defer s.linkMu.Unlock()
	if s.link != nil || !start {
		return s.link, nil
	}
	if s.cfg.NewLink == nil {
		return nil, errors.New("this helper cannot link to another computer")
	}
	key, err := linkKey(s.cfg.DataDir)
	if err != nil {
		return nil, err
	}
	h, err := s.cfg.NewLink(s.linkDir(), key)
	if err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	s.link = h
	ctx, cancel := context.WithCancel(context.Background())
	go s.linkSyncLoop(ctx, h)
	go func() {
		if err := h.Run(ln); err != nil {
			log.Printf("link: %v", err)
		}
		cancel()
		s.linkMu.Lock()
		if s.link == h {
			s.link = nil
		}
		s.linkMu.Unlock()
	}()
	return h, nil
}

// linked is the linked half while this computer is paired with another one, else nil.
func (s *Server) linked() LinkHalf {
	h, _ := s.linkHelper(false)
	if h != nil && h.Status().Paired {
		return h
	}
	return nil
}

// StartLink starts the linked half at launch when this computer was linked before.
func (s *Server) StartLink() {
	if _, err := os.Stat(filepath.Join(s.linkDir(), "state.bin")); err != nil || s.cfg.NewLink == nil {
		return
	}
	if _, err := s.linkHelper(true); err != nil {
		log.Printf("link: %v", err)
	}
}

// stopLink ends the linked half (Unlink, Shutdown).
func (s *Server) stopLink() {
	s.linkMu.Lock()
	h := s.link
	s.link = nil
	s.linkMu.Unlock()
	if h != nil {
		h.Quit()
	}
}

var errLinked = errors.New("this computer is linked to another one and pairs no devices. Unlink it first")

// LinkedView is GET /control/linked.
type LinkedView struct {
	Linked      bool   `json:"linked"`
	Reachable   bool   `json:"reachable"`
	TorProgress int    `json:"tor_progress"`
	Error       string `json:"error,omitempty"`
	Sync        bool   `json:"sync"`                 // this computer's sync goes to the other one's chain
	SyncState   string `json:"sync_state,omitempty"` // "asking" (not delivered yet), "asked", "on" or ""
	SyncError   string `json:"sync_error,omitempty"`
	AIURL       string `json:"ai_url,omitempty"` // the other computer's assistant model, on this computer only
}

func (s *Server) handleLinked(w http.ResponseWriter, _ *http.Request) {
	h := s.linked()
	if h == nil {
		writeJSON(w, http.StatusOK, LinkedView{})
		return
	}
	st := h.Status()
	s.mu.Lock()
	v := LinkedView{Linked: true, Reachable: st.Reachable, TorProgress: st.TorProgress, Error: st.Error,
		Sync: s.st.LinkSync == linkOn, SyncState: s.st.LinkSync, SyncError: s.linkSyncErr}
	if s.syncPort != 0 {
		v.AIURL = fmt.Sprintf("http://127.0.0.1:%d%s", s.syncPort, h.AIPath())
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, v)
}

// handleLink links this computer to the one showing the code: it reads that computer's pairing and pairs
// with it. A wrong, used or expired code changes nothing here.
func (s *Server) handleLink(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if err := readJSON(r, &req); err != nil || req.Code == "" {
		fail(w, http.StatusBadRequest, "need the code")
		return
	}
	if s.linked() != nil {
		fail(w, http.StatusConflict, "this computer is already linked. Unlink it first")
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
	h, err := s.linkHelper(true)
	if err != nil {
		fail(w, http.StatusServiceUnavailable, err.Error())
		return
	}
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
	s.mu.Lock()
	s.endLinkSync()
	s.st.LinkSyncEnd = false // a new pairing starts with no sync
	s.save()
	s.mu.Unlock()
	s.endCodes(true)
	if err := s.reconfigure(); err != nil { // this computer's onion goes down: no device reaches it now
		log.Printf("link: %v", err)
	}
	log.Printf("linked to another computer")
	writeJSON(w, http.StatusOK, map[string]bool{"linked": true})
}

// handleUnlink forgets the other computer; this computer's own onion and devices come back. The other
// computer drops this one with its Remove button, as for a phone.
func (s *Server) handleUnlink(w http.ResponseWriter, _ *http.Request) {
	if h, _ := s.linkHelper(false); h != nil {
		if err := h.Unpair(); err != nil {
			fail(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	s.stopLink()
	_ = os.Remove(filepath.Join(s.linkDir(), "state.bin"))
	s.mu.Lock()
	s.endLinkSync()
	s.st.LinkSyncEnd = false
	s.save()
	s.mu.Unlock()
	if err := s.reconfigure(); err != nil {
		log.Printf("unlink: %v", err)
	}
	log.Printf("unlinked")
	writeJSON(w, http.StatusOK, map[string]bool{"linked": false})
}

// linkHandoff is the other computer's chain and seed while linked with sync, else ok false.
func (s *Server) linkHandoff() (chain, seed string, ok bool) {
	if s.linked() == nil {
		return "", "", false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.st.LinkChain, s.st.LinkSeed, s.st.LinkSync == linkOn
}

// localHandler serves the sync listener: this computer's own sync; while linked, the other computer's
// assistant model too, and its sync once approved, for requests addressed to this listener itself.
func (s *Server) localHandler() http.Handler {
	own := http.MaxBytesHandler(s.sync, phoneBodyMax)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := s.linked()
		if h == nil {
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
			h.ServeAI(w, r)
		case withSync:
			seen := &statusWriter{ResponseWriter: w}
			h.ServeSync(seen, r)
			if seen.code == http.StatusForbidden || seen.code == http.StatusUnauthorized {
				s.checkLinkSyncSoon() // turned off there, or its chain changed
			}
		default:
			own.ServeHTTP(w, r)
		}
	})
}
