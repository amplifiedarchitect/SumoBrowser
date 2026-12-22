// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"net"
	"os"
	"testing"
	"time"
)

// A check by hand against a real browser, skipped unless asked for: it puts
// this end's stream handling (cdpproxy.go) between a local port and a
// browser's DevTools port, so the agent's own tools can be run through it
// without Tor (a phone on USB: adb forward tcp:9571
// localabstract:sumo_devtools_remote).
//
//	SUMO_CDP_BROWSER=127.0.0.1:9571 SUMO_CDP_LISTEN=127.0.0.1:9572 \
//	  SUMO_CDP_FOR=10m go test ./internal/phone -run TestServeARealBrowser -timeout 0
func TestServeARealBrowser(t *testing.T) {
	browser, listen := os.Getenv("SUMO_CDP_BROWSER"), os.Getenv("SUMO_CDP_LISTEN")
	if browser == "" || listen == "" {
		t.Skip("set SUMO_CDP_BROWSER and SUMO_CDP_LISTEN to run")
	}
	lasts, err := time.ParseDuration(os.Getenv("SUMO_CDP_FOR"))
	if err != nil {
		lasts = 10 * time.Minute
	}
	ln, err := net.Listen("tcp", listen)
	if err != nil {
		t.Fatal(err)
	}
	time.AfterFunc(lasts, func() { ln.Close() })
	for {
		pc, err := ln.Accept()
		if err != nil {
			return
		}
		go func() {
			defer pc.Close()
			far, err := net.Dial("tcp", browser)
			if err != nil {
				t.Logf("the browser: %v", err)
				return
			}
			defer far.Close()
			serveCDP(pc, far)
		}()
	}
}
