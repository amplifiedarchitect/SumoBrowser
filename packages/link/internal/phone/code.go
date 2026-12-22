// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"sumo/link/internal/paircode"
)

// codeLookFor: how long a typed code's address is looked for. A computer publishes a fresh one in
// seconds; a wrong code has none.
var codeLookFor = 60 * time.Second

// handleCode reads the pairing a computer serves for a typed code and answers with its text (the QR's),
// which the app then pairs with as with a scan. It changes nothing here: a wrong, used or expired code
// leaves this phone's pairing as it was.
func (h *Helper) handleCode(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "code is required")
		return
	}
	text, code, err := h.ReadCode(r.Context(), req.Code)
	if err != nil {
		fail(w, code, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"payload": text})
}

// ReadCode reads the pairing text a computer serves for a typed code. On failure it gives the HTTP status
// for the caller: 400 not a code, 404 no computer answers it, 503 Tor not ready, 502 not a pairing.
func (h *Helper) ReadCode(ctx context.Context, typed string) (string, int, error) {
	code, err := paircode.Normalize(typed)
	if err != nil {
		return "", http.StatusBadRequest, err
	}
	k, err := paircode.Derive(code)
	if err != nil {
		return "", http.StatusBadRequest, err
	}
	h.startTor()
	ctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	if err := h.waitTor(ctx); err != nil {
		return "", http.StatusServiceUnavailable, err
	}
	text, err := paircode.Fetch(ctx, k, h.codeTor, h.dial, codeLookFor)
	if err != nil {
		log.Printf("code: %v", err)
		if errors.Is(err, paircode.ErrNotFound) {
			return "", http.StatusNotFound, err
		}
		return "", http.StatusBadGateway, err
	}
	if _, err := ParseCode(text); err != nil {
		return "", http.StatusBadGateway, errors.New("the computer's answer was not a pairing")
	}
	return text, http.StatusOK, nil
}

// codeTor is the running tor's control port, for the code's client key.
func (h *Helper) codeTor() (paircode.Tor, error) {
	h.mu.Lock()
	p := h.tor
	h.mu.Unlock()
	if p == nil {
		return nil, errors.New("Tor is not running")
	}
	return p.Ctrl, nil
}
