// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !windows

package tor

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A launcher runs tor (Android: linker64 <apk>!/lib/arm64-v8a/libTor.so): the launcher's own arguments,
// then tor's path, then tor's; the libraries are looked up beside tor, not beside the launcher.
func TestLauncher(t *testing.T) {
	dir := t.TempDir()
	out := filepath.Join(dir, "argv")
	launcher := filepath.Join(dir, "launcher.sh")
	script := "#!/bin/sh\nprintf '%s\\n' \"$@\" \"LD=$LD_LIBRARY_PATH\" > " + out + "\n"
	if err := os.WriteFile(launcher, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	_, err := Start(context.Background(), Options{Exe: "/app.apk!/lib/arm64-v8a/libTor.so",
		Launcher: []string{launcher, "--flag"}, DataDir: filepath.Join(dir, "tor")})
	if err == nil {
		t.Fatal("the stand-in launcher started a tor")
	}
	b, _ := os.ReadFile(out)
	got := strings.Split(strings.TrimSpace(string(b)), "\n")
	if len(got) < 4 || got[0] != "--flag" || got[1] != "/app.apk!/lib/arm64-v8a/libTor.so" || got[2] != "-f" ||
		!strings.HasSuffix(got[3], "torrc") || !strings.HasPrefix(got[len(got)-1], "LD=/app.apk!/lib/arm64-v8a") {
		t.Fatalf("argv %q", got)
	}
}

func TestAnOldCookieIsNeverRead(t *testing.T) {
	dir := t.TempDir()
	portFile, cookie := filepath.Join(dir, "control-port"), filepath.Join(dir, "control_auth_cookie")
	for _, f := range []string{portFile, cookie} {
		if err := os.WriteFile(f, []byte("PORT=127.0.0.1:1\n              the last run"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	ended := errors.New("tor ended")
	_, err := Start(context.Background(), Options{DataDir: dir, Run: func([]string) error {
		for _, f := range []string{portFile, cookie} {
			if _, err := os.Stat(f); err == nil {
				t.Errorf("%s of the last run is still there", filepath.Base(f))
			}
		}
		return ended
	}})
	if err == nil {
		t.Fatal("no tor, and no error")
	}
}

func TestWaitsForTheCookieAfterThePort(t *testing.T) {
	dir := t.TempDir()
	portFile, cookie := filepath.Join(dir, "control-port"), filepath.Join(dir, "control_auth_cookie")
	if err := os.WriteFile(portFile, []byte("PORT=127.0.0.1:9\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	var written atomic.Bool
	time.AfterFunc(300*time.Millisecond, func() {
		written.Store(true)
		_ = os.WriteFile(cookie, make([]byte, cookieSize), 0o600)
	})
	addr, err := waitFiles(context.Background(), portFile, cookie, make(chan struct{}))
	if err != nil || addr != "127.0.0.1:9" || !written.Load() {
		t.Fatalf("%q %v, cookie written: %v", addr, err, written.Load())
	}
}
