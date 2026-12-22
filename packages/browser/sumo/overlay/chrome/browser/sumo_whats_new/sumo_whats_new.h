// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_WHATS_NEW_SUMO_WHATS_NEW_H_
#define CHROME_BROWSER_SUMO_WHATS_NEW_SUMO_WHATS_NEW_H_

#include <string>
#include <string_view>

class PrefRegistrySimple;
class PrefService;

namespace base {
class CommandLine;
class FilePath;
}  // namespace base

// Sumo's own What's New (research/release-plan.md section 7): the first launch
// after a Sumo feature release opens one sumo://whats-new tab, a local page
// built from that release's notes. A Chromium-only update never does.
namespace sumo_whats_new {

// Local State: the switch in Settings > Advanced (on by default).
inline constexpr char kEnabledPref[] = "sumo.whats_new.enabled";
// Local State: the Sumo feature version (major.minor) last seen at a launch.
inline constexpr char kLastVersionPref[] = "sumo.whats_new.last_version";

// Tests only: count a launch made for automation as a person's launch (the
// agents' install marker still counts).
inline constexpr char kForceSwitch[] = "sumo-force-whats-new";

// A file next to sumo.exe that marks the agents' install (written by
// scripts/promote-agents.sh): it never opens the tab, even when a person
// starts it without a CDP port.
inline constexpr char kAgentsInstallMarker[] = "sumo-agents-install";

void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

// "0.53.0.4" -> "0.53"; "" when the version has no minor part.
std::string FeatureVersion(std::string_view version);

// A launch made for automation (the agents' Sumo, tests): a CDP port or pipe,
// headless, --enable-automation or --test-type, unless kForceSwitch is given.
bool AutomationLaunch(const base::CommandLine& command_line);

// The decision for this launch, from the running feature version, the prefs,
// the command line and the folder holding sumo.exe. Records the version in
// any case, so turning the switch on later never shows an old release, and a
// first install (no version recorded yet) shows nothing.
bool TakeStartupTab(PrefService* local_state,
                    const base::CommandLine& command_line,
                    const base::FilePath& exe_dir,
                    std::string_view running_feature_version);

// The same for this process (version_info, DIR_EXE, its command line).
bool TakeStartupTabForThisLaunch(PrefService* local_state);

}  // namespace sumo_whats_new

#endif  // CHROME_BROWSER_SUMO_WHATS_NEW_SUMO_WHATS_NEW_H_
