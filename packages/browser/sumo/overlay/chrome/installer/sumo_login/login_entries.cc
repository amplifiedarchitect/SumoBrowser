// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/installer/sumo_login/login_entries.h"

#include <windows.h>

#include <string>
#include <vector>

#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/logging.h"
#include "base/win/registry.h"

namespace sumo_login {

namespace {

constexpr wchar_t kRunKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
// Whether the user switched an entry off in Task Manager, by the entry's name.
constexpr wchar_t kApprovedKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\"
    L"Run";

// Without regard to case: an entry holds the path as Sumo was started.
bool IsInside(const base::FilePath& program, const base::FilePath& folder) {
  const std::wstring prefix = folder.AsEndingWithSeparator().value();
  return program.value().size() > prefix.size() &&
         base::FilePath::CompareEqualIgnoreCase(
             program.value().substr(0, prefix.size()), prefix);
}

void DeleteValues(const wchar_t* key, const std::vector<std::wstring>& names) {
  base::win::RegKey values(HKEY_CURRENT_USER, key,
                           KEY_SET_VALUE | KEY_QUERY_VALUE);
  if (!values.Valid()) {
    return;
  }
  for (const std::wstring& name : names) {
    if (values.HasValue(name.c_str()) &&
        values.DeleteValue(name.c_str()) != ERROR_SUCCESS) {
      LOG(ERROR) << "Could not remove the login entry " << name;
    }
  }
}

}  // namespace

void RemoveEntriesOf(const base::FilePath& install_dir) {
  if (install_dir.empty()) {
    return;
  }
  std::vector<std::wstring> names;
  for (base::win::RegistryValueIterator it(HKEY_CURRENT_USER, kRunKey);
       it.Valid(); ++it) {
    if (it.Type() == REG_SZ &&
        IsInside(base::CommandLine::FromString(it.Value()).GetProgram(),
                 install_dir)) {
      names.push_back(it.Name());
    }
  }
  DeleteValues(kRunKey, names);
  DeleteValues(kApprovedKey, names);
}

}  // namespace sumo_login
