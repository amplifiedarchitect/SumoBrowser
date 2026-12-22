// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_privacy/sumo_automation_tab_limit.h"

#include <algorithm>
#include <cmath>

#include "base/containers/circular_deque.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"

namespace sumo_privacy {

namespace {

// When the last allowed automation opens happened (UI thread only).
base::circular_deque<base::TimeTicks>& RecentOpens() {
  static base::NoDestructor<base::circular_deque<base::TimeTicks>> opens;
  return *opens;
}

}  // namespace

void RegisterAutomationTabLimitPrefs(PrefRegistrySimple* registry) {
  registry->RegisterBooleanPref(kAutomationTabLimitEnabled, true);
}

std::optional<std::string> CheckAutomationTabOpenAt(bool enabled,
                                                    base::TimeTicks now) {
  if (!enabled) {
    return std::nullopt;
  }
  auto& opens = RecentOpens();
  while (!opens.empty() && now - opens.front() >= kAutomationTabWindow) {
    opens.pop_front();
  }
  if (static_cast<int>(opens.size()) < kAutomationTabBurst) {
    opens.push_back(now);
    return std::nullopt;
  }
  // A refusal is not counted, so a loop that keeps asking gets in again as
  // soon as the window has passed, at the same pace as everyone else.
  const int wait_s = std::max(
      1, static_cast<int>(std::ceil(
             (opens.front() + kAutomationTabWindow - now).InSecondsF())));
  LOG(WARNING) << "Sumo refused a tab opened by automation: more than "
               << kAutomationTabBurst << " in "
               << kAutomationTabWindow.InSeconds() << " s";
  return base::StrCat(
      {"Sumo blocked this new tab: automation may open ",
       base::NumberToString(kAutomationTabBurst), " tabs every ",
       base::NumberToString(kAutomationTabWindow.InSeconds()),
       " seconds. Wait ", base::NumberToString(wait_s),
       " s and try again (Settings > Advanced > Limit tabs opened by "
       "automation)."});
}

std::optional<std::string> CheckAutomationTabOpen(PrefService* local_state) {
  const bool enabled =
      !local_state ||
      !local_state->FindPreference(kAutomationTabLimitEnabled) ||
      local_state->GetBoolean(kAutomationTabLimitEnabled);
  return CheckAutomationTabOpenAt(enabled, base::TimeTicks::Now());
}

void ResetAutomationTabLimitForTesting() {
  RecentOpens().clear();
}

}  // namespace sumo_privacy
