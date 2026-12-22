// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !windows

package tor

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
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
