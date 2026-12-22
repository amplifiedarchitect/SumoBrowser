// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"golang.org/x/sys/windows"
)

// restrictDir gives the Link's folder its own access list: this user, SYSTEM
// and Administrators, inherited by everything in it, nothing from the folders
// above. A profile outside %LOCALAPPDATA% (a test profile on D:, the agents'
// Sumo) otherwise inherits the drive's "Authenticated Users: Modify", and any
// other account on the PC could read the control token, the onion key and the
// sync seed, or add its own phone to state.json.
// Windows carries the new list down to the files already there.
func restrictDir(dir string) error {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return err
	}
	sd, err := windows.SecurityDescriptorFromString(
		"D:P(A;OICI;FA;;;" + user.User.Sid.String() + ")(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)")
	if err != nil {
		return err
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		return err
	}
	return windows.SetNamedSecurityInfo(dir, windows.SE_FILE_OBJECT,
		windows.DACL_SECURITY_INFORMATION|windows.PROTECTED_DACL_SECURITY_INFORMATION, nil, nil, dacl, nil)
}
