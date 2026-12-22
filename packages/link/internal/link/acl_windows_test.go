// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// The Link's folder and the files already in it keep no access for other
// accounts, even when the folder above grants "Authenticated Users: Modify"
// (D:\ does). Run on Windows: GOOS=windows go test -c, then the .exe on a
// folder on D: (SUMO_ACL_TEST_DIR).
func TestRestrictDirDropsOtherAccounts(t *testing.T) {
	base := os.Getenv("SUMO_ACL_TEST_DIR")
	if base == "" {
		base = t.TempDir()
	}
	dir, err := os.MkdirTemp(base, "sumo-link-acl-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	file := filepath.Join(dir, "control.json")
	if err := os.WriteFile(file, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := restrictDir(dir); err != nil {
		t.Fatal(err)
	}
	later := filepath.Join(dir, "state.json") // written after: inherits the list
	if err := os.WriteFile(later, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{dir, file, later} {
		sd, err := windows.GetNamedSecurityInfo(p, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
		if err != nil {
			t.Fatal(err)
		}
		sddl := sd.String()
		for _, other := range []string{";;;AU)", ";;;BU)", ";;;WD)", ";;;IU)"} {
			if strings.Contains(sddl, other) {
				t.Errorf("%s still grants %s: %s", filepath.Base(p), other, sddl)
			}
		}
	}
	if b, err := os.ReadFile(file); err != nil || string(b) != "{}" {
		t.Fatalf("this user can no longer read its own file: %v", err)
	}
}
