// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build windows

package main

import (
	"time"

	"golang.org/x/sys/windows"
)

// processGone waits up to timeout for process pid to end; true if it has.
func processGone(pid int, timeout time.Duration) bool {
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		// No such process, or it ended before we looked. One we may not open still runs.
		return err != windows.ERROR_ACCESS_DENIED
	}
	defer windows.CloseHandle(h)
	ev, err := windows.WaitForSingleObject(h, uint32(timeout.Milliseconds()))
	return err == nil && ev == windows.WAIT_OBJECT_0
}
