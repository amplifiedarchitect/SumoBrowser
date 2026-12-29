// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"context"
	"errors"
	"log"
	"net/http"
	"time"
)

// The linked computer's side of sync by approval. Its person asks once; this loop delivers the ask, waits for
// the person at the other computer, and follows what that computer says from then on. The other side, which
// refuses everything else, is computer.go.

// State.LinkSync.
const (
	linkAsking = "asking" // wanted here, not delivered yet
	linkAsked  = "asked"  // delivered, waiting for the approval
	linkOn     = "on"
)

// Timings; tests shorten them.
var (
	linkSyncAskedEvery = 10 * time.Second // while waiting for an answer
	linkSyncSlowAfter  = 15 * time.Minute // asked this long: once a minute is enough
	linkSyncSlowEvery  = time.Minute
	linkSyncOnEvery    = 5 * time.Minute
	linkSyncKickEvery  = 5 * time.Second
	linkSyncCallLimit  = 2 * time.Minute
)

var errOldHost = errors.New("the other computer's Sumo must be updated before it can approve sync")

// statusWriter remembers the status of an answer that streams through it.
type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(code int) {
	if w.code == 0 {
		w.code = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// endLinkSync ends sync with the other computer here: its seed goes, this computer's own sync answers its
// profiles again, and those still on the other's chain leave it. Nothing is sent to the other computer's
// chain. Called with mu held; the caller saves.
func (s *Server) endLinkSync() {
	if s.st.LinkChain != "" {
		s.st.LinkLeave = s.st.LinkChain
	}
	s.st.LinkSync, s.st.LinkSeed, s.st.LinkChain = "", "", ""
	s.linkSyncErr = ""
}

// handleLinkedSync is the person here asking for the other computer's sync, or ending it.
func (s *Server) handleLinkedSync(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Want *bool `json:"want"`
	}
	if err := readJSON(r, &req); err != nil || req.Want == nil {
		fail(w, http.StatusBadRequest, "need want")
		return
	}
	if s.linkedPC(0) == nil {
		fail(w, http.StatusConflict, "this computer is not linked to one it can sync with")
		return
	}
	s.mu.Lock()
	switch {
	case !*req.Want && s.st.LinkSync != "":
		s.endLinkSync()
		s.st.LinkSyncEnd = true
	case *req.Want && s.st.LinkSync == "":
		s.st.LinkSync, s.st.LinkSyncEnd, s.linkSyncErr = linkAsking, false, ""
	}
	s.save()
	s.mu.Unlock()
	s.checkLinkSyncSoon()
	s.handleLinked(w, r)
}

func (s *Server) checkLinkSyncSoon() {
	select {
	case s.linkSyncKick <- struct{}{}:
	default:
	}
}

// linkSyncLoop keeps this computer's sync with the other one as both sides want it, until ctx ends.
func (s *Server) linkSyncLoop(ctx context.Context, h LinkHalf) {
	started := time.Now()
	last := ""
	for {
		s.checkLinkSync(ctx, h)
		s.mu.Lock()
		state, end := s.st.LinkSync, s.st.LinkSyncEnd
		s.mu.Unlock()
		if state != last {
			started, last = time.Now(), state
		}
		var next <-chan time.Time // nil: nothing to follow until a kick
		switch {
		case state == linkOn:
			next = time.After(linkSyncOnEvery)
		case state != "" || end:
			every := linkSyncAskedEvery
			if time.Since(started) > linkSyncSlowAfter {
				every = linkSyncSlowEvery
			}
			next = time.After(every)
		}
		select {
		case <-ctx.Done():
			return
		case <-next:
		case <-s.linkSyncKick:
			if state == linkOn { // a refused request asks at most this often
				select {
				case <-ctx.Done():
					return
				case <-time.After(min(linkSyncKickEvery, linkSyncOnEvery)):
				}
			}
		}
	}
}

// checkLinkSync tells the other computer what is wanted here, or asks where it stands, and takes its answer.
func (s *Server) checkLinkSync(ctx context.Context, h LinkHalf) {
	s.mu.Lock()
	state, end := s.st.LinkSync, s.st.LinkSyncEnd
	s.mu.Unlock()
	if (state == "" && !end) || !h.Status().Paired {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, linkSyncCallLimit)
	defer cancel()
	var out LinkSync
	var code int
	var err error
	if end || state == linkAsking {
		code, err = h.Call(ctx, http.MethodPost, "/link/sync", map[string]bool{"want": !end}, &out)
	} else {
		code, err = h.Call(ctx, http.MethodGet, "/link/sync", nil, &out)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.st.LinkSync != state || s.st.LinkSyncEnd != end {
		s.checkLinkSyncSoon() // the person changed it meanwhile
		return
	}
	before := *s.st
	defer func() {
		if s.st.LinkSync != before.LinkSync || s.st.LinkSyncEnd != before.LinkSyncEnd ||
			s.st.LinkSeed != before.LinkSeed || s.st.LinkChain != before.LinkChain {
			s.save()
		}
	}()
	switch {
	case err != nil:
		s.linkSyncErr = "The other computer is not responding. Trying again."
	case code == http.StatusUnauthorized: // removed there
		s.endLinkSync()
		s.st.LinkSyncEnd = false
	case code == http.StatusNotFound:
		s.endLinkSync()
		s.st.LinkSyncEnd = false
		if !end {
			s.linkSyncErr = errOldHost.Error()
		}
	case code != http.StatusOK:
		s.linkSyncErr = "The other computer could not answer. Trying again."
	case end:
		s.st.LinkSyncEnd = false
	case out.Sync == syncApproved && out.Chain != "" && out.Seed != "":
		if state != linkOn {
			log.Printf("sync with the other computer is approved")
		}
		s.st.LinkSync, s.st.LinkChain, s.st.LinkSeed, s.st.LinkLeave = linkOn, out.Chain, out.Seed, ""
		s.linkSyncErr = ""
	case out.Sync != "": // asked, or approved before that computer has a chain
		if state == linkOn {
			s.endLinkSync()
		}
		s.st.LinkSync, s.linkSyncErr = linkAsked, ""
	case state != linkAsking:
		log.Printf("sync was turned off on the other computer")
		s.endLinkSync()
	}
}
