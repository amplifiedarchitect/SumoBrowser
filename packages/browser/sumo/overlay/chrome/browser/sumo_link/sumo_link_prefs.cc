// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_link/sumo_link_prefs.h"

#include "base/strings/string_number_conversions.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_service.h"

namespace sumo_link {

void RegisterLocalStatePrefs(PrefRegistrySimple* registry) {
  registry->RegisterBooleanPref(kEnabledPref, false);
  registry->RegisterBooleanPref(kTrayOnClosePref, true);
  registry->RegisterBooleanPref(kTrayNoticePref, true);
  registry->RegisterBooleanPref(kStartAtLoginPref, true);
  registry->RegisterBooleanPref(kStartBlockedPref, false);
  registry->RegisterIntegerPref(kControlPortPref, 0);
  registry->RegisterStringPref(kControlTokenPref, std::string());
  registry->RegisterIntegerPref(kSyncPortPref, 0);
}

GURL GetSyncServiceURL(const PrefService* local_state) {
  const int port = local_state ? local_state->GetInteger(kSyncPortPref) : 0;
  if (port <= 0 || port > 65535) {
    return GURL();
  }
  return GURL("http://127.0.0.1:" + base::NumberToString(port) + "/v2");
}

}  // namespace sumo_link
