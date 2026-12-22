// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build !windows

package link

import "os"

// restrictDir: this user only (acl_windows.go says why). The files in it are
// written 0600.
func restrictDir(dir string) error { return os.Chmod(dir, 0o700) }
