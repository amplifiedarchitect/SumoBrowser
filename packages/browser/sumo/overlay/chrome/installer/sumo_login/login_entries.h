// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_INSTALLER_SUMO_LOGIN_LOGIN_ENTRIES_H_
#define CHROME_INSTALLER_SUMO_LOGIN_LOGIN_ENTRIES_H_

namespace base {
class FilePath;
}

// What Windows starts for this user at sign-in, seen from the uninstaller.
namespace sumo_login {

// Removes each entry that starts a program inside `install_dir`. Sumo writes
// one per data folder (chrome/browser/sumo_link/sumo_link_manager.cc), so an
// install can have several under names it does not know; another install's
// entries start its own programs and stay.
void RemoveEntriesOf(const base::FilePath& install_dir);

}  // namespace sumo_login

#endif  // CHROME_INSTALLER_SUMO_LOGIN_LOGIN_ENTRIES_H_
