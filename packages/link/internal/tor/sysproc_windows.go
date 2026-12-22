// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build windows

package tor

import (
	"os/exec"
	"syscall"
)

// createNoWindow is CREATE_NO_WINDOW: tor.exe is a console program, and
// Sumo never shows a console window (as sumo_tor_launcher.cc launches it).
const createNoWindow = 0x08000000

// platformCmd hides tor's console window.
func platformCmd(cmd *exec.Cmd, _ string) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}
