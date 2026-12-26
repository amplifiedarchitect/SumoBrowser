// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal(what)
}

// A connection that hangs is given up, and the next try gets through.
func TestAHungTryIsDropped(t *testing.T) {
	old := dialTries
	dialTries = []time.Duration{100 * time.Millisecond, time.Second}
	t.Cleanup(func() { dialTries = old })
	socks, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer socks.Close()
	var tries atomic.Int32
	go func() {
		for {
			c, err := socks.Accept()
			if err != nil {
				return
			}
			go func(n int32) {
				b := make([]byte, 64)
				_, _ = io.ReadFull(c, b[:3])
				_, _ = c.Write([]byte{5, 0})
				_, _ = c.Read(b)
				if n > 1 {
					_, _ = c.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0})
				}
			}(tries.Add(1))
		}
	}()
	h, _ := newHelper(t, t.TempDir(), "")
	h.socks = socks.Addr().String()
	c, err := h.dialTor(context.Background(), "abc.onion:80")
	if err != nil || tries.Load() != 2 {
		t.Fatalf("%d tries: %v", tries.Load(), err)
	}
	c.Close()
}

// The PC does not answer at first: the helper keeps trying by itself. What a request shows is the status at once.
func TestItKeepsTryingAndTheStatusFollowsTheTraffic(t *testing.T) {
	oldFirst, oldMost := checkFirst, checkMost
	checkFirst, checkMost = 20*time.Millisecond, 40*time.Millisecond
	pc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("{}")) }))
	defer pc.Close()
	h, _ := newHelper(t, t.TempDir(), "")
	t.Cleanup(func() { h.Quit(); h.wg.Wait(); checkFirst, checkMost = oldFirst, oldMost })
	h.st = &State{Onion: strings.Repeat("a", 56), Token: "t"}
	var up atomic.Bool
	h.dial = func(ctx context.Context, _ string) (net.Conn, error) {
		if !up.Load() {
			return nil, errors.New("no PC")
		}
		var d net.Dialer
		return d.DialContext(ctx, "tcp", strings.TrimPrefix(pc.URL, "http://"))
	}
	ask := func() error {
		req, _ := http.NewRequest(http.MethodGet, "http://"+h.st.Onion+".onion/x", nil)
		resp, err := h.rt.RoundTrip(req)
		if err == nil {
			resp.Body.Close()
		}
		return err
	}
	up.Store(true)
	if err := ask(); err != nil || !h.Status().Reachable {
		t.Fatalf("an answered request did not show as connected: %v", err)
	}
	up.Store(false)
	if err := ask(); err == nil || h.Status().Reachable {
		t.Fatalf("a failed request still showed as connected: %v", err)
	}
	h.wg.Go(h.checkLoop)
	time.Sleep(60 * time.Millisecond)
	up.Store(true)
	eventually(t, "it did not connect again by itself", func() bool { return h.Status().Reachable })
}
