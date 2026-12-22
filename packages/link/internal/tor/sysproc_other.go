// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !windows

package tor

import (
	"os"
	"os/exec"
	"path/filepath"
)

// platformCmd lets tor find the libraries the Tor Expert Bundle ships beside it (libevent, OpenSSL:
// the Linux bundle's tor has no RUNPATH; Tor Browser starts it the same way). torPath is tor's own path
// (cmd.Path, unless a launcher runs it; bionic reads an "<apk>!/lib/<abi>" folder too).
func platformCmd(cmd *exec.Cmd, torPath string) {
	libs := filepath.Dir(torPath)
	if old := os.Getenv("LD_LIBRARY_PATH"); old != "" {
		libs += string(os.PathListSeparator) + old
	}
	cmd.Env = append(os.Environ(), "LD_LIBRARY_PATH="+libs)
}
