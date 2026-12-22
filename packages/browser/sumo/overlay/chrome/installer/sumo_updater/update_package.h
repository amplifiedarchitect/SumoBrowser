// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_INSTALLER_SUMO_UPDATER_UPDATE_PACKAGE_H_
#define CHROME_INSTALLER_SUMO_UPDATER_UPDATE_PACKAGE_H_

#include <stdint.h>

#include <optional>
#include <string>
#include <string_view>

#include "base/containers/span.h"
#include "base/files/file_path.h"
#include "base/values.h"

// What a small update carries, and how the new release's installer files are rebuilt from it
// and the Sumo that is installed. small_update.py writes the package; the two share the names.
namespace sumo_updater {

// The files a rebuild leaves in its folder.
inline constexpr wchar_t kSetupName[] = L"setup.exe";
inline constexpr wchar_t kArchiveName[] = L"chrome.7z";

// The Sumo that is installed for this user: the newest version on disk, which may still wait for
// a restart, and the folder that holds its version folder.
struct InstalledSumo {
  std::string version;
  base::FilePath dir;
};
std::optional<InstalledSumo> FindInstalledSumo();

// Lower-case hex SHA-256, empty when Windows can't compute it.
std::string Sha256(base::span<const uint8_t> data);

// The 7z archive behind the last section of the program `image`; empty when there is none.
// A code signature added later comes after it and doesn't hide it.
base::span<const uint8_t> FindPayload(base::span<const uint8_t> image);

// Unpacks this program's payload into `dir` and returns its update.json.
std::optional<base::DictValue> OpenPackage(const base::FilePath& dir);

// Builds setup.exe and chrome.7z of the new release in `dir`. True only when both are byte for
// byte the files of the full installer (size and SHA-256 from update.json).
bool Rebuild(const base::DictValue& package,
             const base::FilePath& parts,
             const InstalledSumo& installed,
             const base::FilePath& dir);

}  // namespace sumo_updater

#endif  // CHROME_INSTALLER_SUMO_UPDATER_UPDATE_PACKAGE_H_
