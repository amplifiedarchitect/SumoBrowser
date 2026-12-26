// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strings"
)

// A paired computer (the host's side of linked.go). It gets the use of this computer's assistant model and
// nothing else: no sync until its person asked and the person here approved, no chats, scheduled tasks or
// folder files. Every rule is checked here, on the host.

// kindHeader says what a paired device is, on each of its requests. Older helpers send none.
const kindHeader = "X-Sumo-Link-Kind"

// Device.Kind and Pairing.Kind; "" is a device from before kinds.
const (
	kindPhone    = "phone"
	kindComputer = "computer"
)

// Device.Sync, for a computer.
const (
	syncAsked    = "asked"
	syncApproved = "approved"
)

// linkModelHeader carries the model server ticked for SumoLink to the agent server, if one is.
const linkModelHeader = "X-Sumo-Link-Model"

var (
	mobileUA  = regexp.MustCompile(`(?i)android|ios-|iphone|ipad`)
	desktopUA = regexp.MustCompile(`(?i)\b(win|windows|mac|macintosh|linux|x11|cros|freebsd|openbsd)\b`)
)

// learnKind keeps what the device says it is. A computer stays one: nothing it sends later makes it a
// phone. Called with mu held; true when the state changed.
func (d *Device) learnKind(header string) bool {
	if d.Kind == kindComputer || d.Kind == header || (header != kindComputer && header != kindPhone) {
		return false
	}
	if header == kindPhone && d.Kind != "" {
		return false
	}
	d.Kind = header
	return true
}

func (s *Server) isComputer(d *Device) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return d.Kind == kindComputer
}

// phonesOnly refuses a paired computer.
func (s *Server) phonesOnly(h func(http.ResponseWriter, *http.Request, *Device)) func(http.ResponseWriter, *http.Request, *Device) {
	return func(w http.ResponseWriter, r *http.Request, d *Device) {
		if s.isComputer(d) {
			fail(w, http.StatusForbidden, "this route is not available to a linked computer")
			return
		}
		h(w, r, d)
	}
}

// maySync: a phone syncs, a computer only once approved. A helper from before kinds does not say what it is;
// the browser's own User-Agent on the sync request does, and one that names no system is refused.
func (s *Server) maySync(d *Device, userAgent string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if d.Kind != kindComputer {
		if mobileUA.MatchString(userAgent) {
			return true
		}
		if !desktopUA.MatchString(userAgent) {
			return d.Kind == kindPhone
		}
		d.Kind = kindComputer
		s.save()
	}
	return d.Sync == syncApproved
}

// syncLife is the context a device's sync requests run under: turning its sync off ends them.
func syncLife(id string) string { return "sync:" + id }

// LinkSync is /link/sync: where a computer's sync with this one stands. The chain and its seed go over only
// once approved.
type LinkSync struct {
	Sync  string `json:"sync"` // "", "asked" or "approved"
	Chain string `json:"chain_id,omitempty"`
	Seed  string `json:"seed,omitempty"`
}

// handleLinkSync answers a computer (GET), and takes its ask for sync or its end (POST {"want": bool}).
func (s *Server) handleLinkSync(w http.ResponseWriter, r *http.Request, d *Device) {
	if !s.isComputer(d) {
		fail(w, http.StatusForbidden, "this route is for linked computers")
		return
	}
	if r.Method == http.MethodPost {
		var req struct {
			Want *bool `json:"want"`
		}
		if err := readJSON(r, &req); err != nil || req.Want == nil {
			fail(w, http.StatusBadRequest, "need want")
			return
		}
		s.setDeviceSync(d.ID, func(d *Device) {
			switch {
			case !*req.Want:
				d.Sync = ""
			case d.Sync == "":
				d.Sync = syncAsked
			}
		})
	}
	s.mu.Lock()
	out := LinkSync{Sync: d.Sync}
	if d.Sync == syncApproved {
		out.Chain, out.Seed = s.st.SyncChain, s.st.SyncSeed
	}
	s.mu.Unlock()
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, out)
}

// setDeviceSync changes one device's sync; false: no such device. A device that may no longer sync has its
// open requests ended.
func (s *Server) setDeviceSync(id string, change func(*Device)) bool {
	s.mu.Lock()
	d := s.st.device(id)
	if d == nil {
		s.mu.Unlock()
		return false
	}
	change(d)
	off := d.Sync != syncApproved
	s.save()
	s.mu.Unlock()
	if off {
		s.revokeDevice(syncLife(id))
	}
	return true
}

// handleDeviceSync is the person here approving a computer's sync, or turning it off.
func (s *Server) handleDeviceSync(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Approved *bool `json:"approved"`
	}
	if err := readJSON(r, &req); err != nil || req.Approved == nil {
		fail(w, http.StatusBadRequest, "need approved")
		return
	}
	asked := true
	found := s.setDeviceSync(r.PathValue("id"), func(d *Device) {
		switch {
		case !*req.Approved:
			d.Sync = ""
		case d.Kind == kindComputer && d.Sync != "":
			d.Sync = syncApproved
		default:
			asked = false
		}
	})
	switch {
	case !found:
		fail(w, http.StatusNotFound, "no such device")
	case !asked:
		fail(w, http.StatusConflict, "this device did not ask for sync")
	default:
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

// assistantRoutes: this computer's assistant model, as the agent server serves it to a linked computer
// (packages/agent: routes/sumo-link.ts), under /ai/v1.
var assistantRoutes = map[string]string{"/config": http.MethodGet, "/language-model": http.MethodPost}

// handleAssistant passes a linked computer's model request to this computer's agent server, which runs it on
// whatever model the assistant here uses.
func (s *Server) handleAssistant(w http.ResponseWriter, r *http.Request, rest string) {
	if r.Method != assistantRoutes[rest] {
		fail(w, http.StatusMethodNotAllowed, "use "+assistantRoutes[rest])
		return
	}
	target, launchKey, err := s.provenAgent(r.Context())
	if err != nil {
		if rest == "/config" {
			writeJSON(w, http.StatusOK, map[string]string{"state": "closed"})
			return
		}
		fail(w, http.StatusServiceUnavailable, "Sumo is closed on the other computer. Open it there to use its assistant.")
		return
	}
	s.mu.Lock()
	model := s.st.AITarget
	s.mu.Unlock()
	p := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			toAgent(pr, target, "/sumo-link"+rest, launchKey)
			if model != "" {
				pr.Out.Header.Set(linkModelHeader, model)
			}
		},
		FlushInterval: -1,
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			fail(w, http.StatusBadGateway, "the other computer's assistant is not responding")
		},
	}
	p.ServeHTTP(w, r)
}

// toAgent points a request at this computer's agent server. Nothing the device sent speaks for this
// computer: its token, cookies, referrer and any header of ours are dropped, then ours are set.
func toAgent(pr *httputil.ProxyRequest, target *url.URL, path, launchKey string) {
	pr.Out.URL.Scheme, pr.Out.URL.Host = target.Scheme, target.Host
	pr.Out.URL.Path, pr.Out.URL.RawPath = target.Path+path, ""
	pr.Out.Host = target.Host
	for k := range pr.Out.Header {
		if strings.HasPrefix(strings.ToLower(k), "x-sumo-") {
			pr.Out.Header.Del(k)
		}
	}
	pr.Out.Header.Del("Authorization")
	pr.Out.Header.Del("Cookie")
	pr.Out.Header.Del("Referer")
	pr.Out.Header.Set("Origin", sumoAppOrigin)
	pr.Out.Header.Set(launchKeyHeader, launchKey)
}
