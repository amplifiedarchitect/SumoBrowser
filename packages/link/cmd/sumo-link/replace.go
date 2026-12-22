// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"

	"sumo/link/internal/link"
)

// How long a running helper gets to stop after POST /control/shutdown.
const replaceWait = 20 * time.Second

// linkClient asks the running helper; it never follows a proxy or a redirect.
var linkClient = &http.Client{
	Timeout:       3 * time.Second,
	Transport:     &http.Transport{Proxy: nil, DisableKeepAlives: true},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// shouldStart decides what this helper does about one already running for the
// same folder (its control.json). A helper belongs to the browser that started
// it, and one folder has one browser, so a running helper is a leftover (an
// older build's, or a browser's that is on its way out) and this one takes its
// place:
//   - none running, or it does not answer: start;
//   - one runs: ask it to stop (POST /control/shutdown), wait for its process
//     to end, then start; if it does not end, quit (two never run on one folder).
//
// gone(pid, timeout) reports whether that process ended within timeout.
func shouldStart(data string, gone func(pid int, timeout time.Duration) bool) bool {
	b, err := os.ReadFile(link.ControlFile(data))
	if err != nil {
		return true
	}
	var ci link.ControlInfo
	if json.Unmarshal(b, &ci) != nil || ci.Port == 0 {
		return true
	}
	base := fmt.Sprintf("http://127.0.0.1:%d/control/", ci.Port)
	if code := controlCall(http.MethodGet, base+"status", ci.Token, nil); code != http.StatusOK {
		return true // not running (or not a helper of this folder): start
	}
	log.Printf("a sumo-link (pid %d) already runs for %s: asking it to stop", ci.PID, data)
	if code := controlCall(http.MethodPost, base+"shutdown", ci.Token, nil); code != http.StatusOK {
		log.Printf("the running sumo-link refused to stop (%d): quitting", code)
		return false
	}
	if ci.PID <= 0 || !gone(ci.PID, replaceWait) {
		log.Printf("the running sumo-link (pid %d) did not stop within %s: quitting", ci.PID, replaceWait)
		return false
	}
	return true
}

// controlCall makes one control-API call; the status code, 0 if none came.
func controlCall(method, url, token string, out any) int {
	req, err := http.NewRequest(method, url, nil)
	if err != nil {
		return 0
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := linkClient.Do(req)
	if err != nil {
		return 0
	}
	defer resp.Body.Close()
	if out != nil && resp.StatusCode == http.StatusOK {
		if json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(out) != nil {
			return 0
		}
	}
	return resp.StatusCode
}
