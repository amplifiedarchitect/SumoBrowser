// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Shields' cookies switch acts through Chromium's own cookie settings: the
// default is profile.cookie_controls_mode (third-party cookies blocked, set
// by Sumo's pref defaults), and a site whose cookies switch or Shields are off
// gets Chromium's third-party-cookie exception for it (the same one Chromium's
// own "allow third-party cookies for this site" uses).

#ifndef CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_COOKIES_H_
#define CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_COOKIES_H_

#include <string_view>

class Profile;

namespace sumo_shields {

// Makes Chromium's cookie settings for pages of `host` match Shields: third-
// party cookies blocked there when the cookies switch is on for the site
// (sumo_shields_site_settings.h), else allowed. Call after any change to the
// site's switches.
void ApplyCookiesForHost(Profile* profile, std::string_view host);

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_SUMO_SHIELDS_COOKIES_H_
