// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"sumo/link/internal/link"
)

// fakeLink is a running helper for one folder: control.json plus the two
// control routes shouldStart uses.
type fakeLink struct {
	data      string
	shutdowns atomic.Int32
}

func newFakeLink(t *testing.T, version string, pid int) *fakeLink {
	t.Helper()
	f := &fakeLink{data: t.TempDir()}
	const token = "tok"
	mux := http.NewServeMux()
	mux.HandleFunc("GET /control/status", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_ = json.NewEncoder(w).Encode(link.Status{Running: true, Version: version})
	})
	mux.HandleFunc("POST /control/shutdown", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		f.shutdowns.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	port, _ := strconv.Atoi(srv.URL[len("http://127.0.0.1:"):])
	writeControl(t, f.data, link.ControlInfo{Port: port, Token: token, PID: pid, Version: version})
	return f
}

func writeControl(t *testing.T, data string, ci link.ControlInfo) {
	t.Helper()
	b, _ := json.Marshal(ci)
	if err := os.WriteFile(link.ControlFile(data), b, 0o600); err != nil {
		t.Fatal(err)
	}
}

// goneAfterShutdown is processGone for a fake: the process "ends" only once it
// was asked to stop.
func (f *fakeLink) goneAfterShutdown(int, time.Duration) bool { return f.shutdowns.Load() > 0 }

func TestARunningLinkIsReplaced(t *testing.T) {
	for _, running := range []string{"0.2.2", "0.2.3", "1.0.0", "dev"} {
		f := newFakeLink(t, running, 4242)
		if !shouldStart(f.data, f.goneAfterShutdown) {
			t.Fatalf("running %s: the new helper quit beside it", running)
		}
		if f.shutdowns.Load() != 1 {
			t.Fatalf("running %s: asked to stop %d times, want 1", running, f.shutdowns.Load())
		}
	}
}

func TestARunningLinkThatDoesNotStopIsNotJoined(t *testing.T) {
	f := newFakeLink(t, "0.2.2", 4242)
	if shouldStart(f.data, func(int, time.Duration) bool { return false }) {
		t.Fatal("started while the other helper still runs")
	}
}

func TestNoRunningLinkStarts(t *testing.T) {
	data := t.TempDir()
	if !shouldStart(data, processGone) {
		t.Fatal("no control.json: did not start")
	}
	// A stale control.json whose port no longer answers.
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	port := ln.Addr().(*net.TCPAddr).Port
	_ = ln.Close()
	writeControl(t, data, link.ControlInfo{Port: port, Token: "tok", PID: 4242, Version: "0.2.2"})
	if !shouldStart(data, processGone) {
		t.Fatal("a stale control.json: did not start")
	}
}

func TestProcessGoneWaitsForTheProcess(t *testing.T) {
	exe, err := exec.LookPath("sleep")
	if err != nil {
		t.Skip("no sleep command")
	}
	cmd := exec.Command(exe, "0.5")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	pid := cmd.Process.Pid
	go func() { _ = cmd.Wait() }() // reap it, as the system does for another program
	if processGone(pid, 50*time.Millisecond) {
		t.Fatal("a running process read as gone")
	}
	if !processGone(pid, 5*time.Second) {
		t.Fatal("an ended process read as running")
	}
}

func TestTheHelperStopsWhenItsBrowserIsGone(t *testing.T) {
	exe, err := exec.LookPath("sleep")
	if err != nil {
		t.Skip("no sleep command")
	}
	cmd := exec.Command(exe, "0.3")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	go func() { _ = cmd.Wait() }()
	stopped := make(chan struct{})
	go stopWithOwner(cmd.Process.Pid, processGone, func() { close(stopped) })
	select {
	case <-stopped:
		t.Fatal("stopped while its browser still ran")
	case <-time.After(100 * time.Millisecond):
	}
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("still running 5 s after its browser ended")
	}
}
