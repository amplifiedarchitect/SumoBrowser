// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_PRIVACY_SUMO_AUTOMATION_TAB_LIMIT_H_
#define CHROME_BROWSER_SUMO_PRIVACY_SUMO_AUTOMATION_TAB_LIMIT_H_

#include <optional>
#include <string>

#include "base/time/time.h"

class PrefRegistrySimple;
class PrefService;

namespace sumo_privacy {

// Sumo: tabs that automation opens (CDP: /json/new, Target.createTarget,
// Browser.createTab/createWindow/duplicateTab) are limited to a few at a time,
// so an AI loop or a runaway script can't fill the machine's memory with tabs.
// Tabs a person opens never pass through here. Local State pref, on by
// default; the switch is in the agent's Settings > Advanced page.
inline constexpr char kAutomationTabLimitEnabled[] =
    "sumo.automation_tab_limit_enabled";

// At most kAutomationTabBurst opens in any kAutomationTabWindow.
inline constexpr int kAutomationTabBurst = 5;
inline constexpr base::TimeDelta kAutomationTabWindow = base::Seconds(10);

void RegisterAutomationTabLimitPrefs(PrefRegistrySimple* registry);

// Call once for every tab or window automation asks to open, on the UI thread.
// Returns std::nullopt and counts the open when it is allowed; otherwise the
// reason to send back to the caller. `local_state` may be null (limit on).
std::optional<std::string> CheckAutomationTabOpen(PrefService* local_state);

// The same check at a given time, for tests.
std::optional<std::string> CheckAutomationTabOpenAt(bool enabled,
                                                    base::TimeTicks now);
void ResetAutomationTabLimitForTesting();

}  // namespace sumo_privacy

#endif  // CHROME_BROWSER_SUMO_PRIVACY_SUMO_AUTOMATION_TAB_LIMIT_H_
