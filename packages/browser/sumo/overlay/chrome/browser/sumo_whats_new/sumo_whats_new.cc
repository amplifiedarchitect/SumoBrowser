// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_whats_new/sumo_whats_new.h"

#include <vector>

#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/path_service.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/version_info/version_info.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"

namespace sumo_whats_new {

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterBooleanPref(kEnabledPref, true);
  registry->RegisterStringPref(kLastVersionPref, std::string());
}

std::string FeatureVersion(std::string_view version) {
  const std::vector<std::string_view> parts = base::SplitStringPiece(
      version, ".", base::TRIM_WHITESPACE, base::SPLIT_WANT_ALL);
  if (parts.size() < 2 || parts[0].empty() || parts[1].empty()) {
    return std::string();
  }
  return base::JoinString({parts[0], parts[1]}, ".");
}

bool AutomationLaunch(const base::CommandLine& command_line) {
  if (command_line.HasSwitch(kForceSwitch)) {
    return false;
  }
  for (const char* name : {"remote-debugging-port", "remote-debugging-pipe",
                           "headless", "enable-automation", "test-type"}) {
    if (command_line.HasSwitch(name)) {
      return true;
    }
  }
  return false;
}

bool TakeStartupTab(PrefService* local_state,
                    const base::CommandLine& command_line,
                    const base::FilePath& exe_dir,
                    std::string_view running_feature_version) {
  if (!local_state || running_feature_version.empty()) {
    return false;
  }
  const std::string last = local_state->GetString(kLastVersionPref);
  if (last == running_feature_version) {
    return false;  // the same feature release (a Chromium-only update too)
  }
  // An automation launch leaves the record alone: the person's next launch of
  // this profile still gets the page.
  if (AutomationLaunch(command_line) ||
      (!exe_dir.empty() &&
       base::PathExists(exe_dir.AppendASCII(kAgentsInstallMarker)))) {
    return false;
  }
  local_state->SetString(kLastVersionPref, std::string(running_feature_version));
  return !last.empty() && local_state->GetBoolean(kEnabledPref);
}

bool TakeStartupTabForThisLaunch(PrefService* local_state) {
  base::FilePath exe_dir;
  base::PathService::Get(base::DIR_EXE, &exe_dir);
  return TakeStartupTab(local_state, *base::CommandLine::ForCurrentProcess(),
                        exe_dir,
                        FeatureVersion(version_info::GetSumoVersionNumber()));
}

}  // namespace sumo_whats_new
