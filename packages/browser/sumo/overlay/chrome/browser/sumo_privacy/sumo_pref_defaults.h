// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sumo contacts no Google service by default. Features that
// Chromium controls with a pref get a Sumo default here, the one place for them;
// the user can still turn each one on in Settings. Called at the end of
// RegisterProfilePrefs / RegisterLocalState (chrome/browser/prefs/browser_prefs.cc),
// after every pref it changes is registered. Code-level switches that have no pref
// are ungoogled-chromium patches in series_patches/series.

#ifndef CHROME_BROWSER_SUMO_PRIVACY_SUMO_PREF_DEFAULTS_H_
#define CHROME_BROWSER_SUMO_PRIVACY_SUMO_PREF_DEFAULTS_H_

class PrefRegistrySimple;

namespace user_prefs {
class PrefRegistrySyncable;
}  // namespace user_prefs

namespace sumo_privacy {

// Profile prefs: Safe Browsing (lookups and list updates to
// safebrowsing.googleapis.com), translate (translate.googleapis.com), and
// extensions that other programs register for every Chromium browser under
// HKCU/HKLM\Software\Google\Chrome\Extensions (they install from the Chrome Web
// Store with no user action; already-installed ones are removed). Web Store
// installs the user starts are not affected. (The navigation-error helpers,
// alternate_error_pages.enabled, are already off in Sumo's patch of
// profile_network_context_service.cc.)
void SetProfilePrefDefaults(user_prefs::PrefRegistrySyncable* registry);

// Local State: usage statistics (UMA) off even when an old Chromium/Google Update
// registry value says otherwise.
void SetLocalStatePrefDefaults(PrefRegistrySimple* registry);

}  // namespace sumo_privacy

#endif  // CHROME_BROWSER_SUMO_PRIVACY_SUMO_PREF_DEFAULTS_H_
