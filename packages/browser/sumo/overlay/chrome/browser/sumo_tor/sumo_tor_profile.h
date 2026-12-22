// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The profile behind Tor windows: an off-the-record profile of the regular
// profile (nothing is written to disk) whose OTRProfileID starts with "Tor::".
// Patched Chromium code keys off that prefix: profile.cc lets it have browser
// windows, off_the_record_profile_impl.cc makes it private like Incognito
// (theme, no history), proxy_config_monitor.cc gives it the fixed Tor proxy,
// browser_commands.cc keeps Ctrl+N inside Tor.
//
// No leaks: every request goes to tor's SOCKS5 port (hostnames resolve inside
// Tor, so no DNS leaves the machine; localhost is not exempt); no pref, policy
// or extension can change that proxy; WebRTC may only use proxied UDP, which
// SOCKS has none of; network prediction is off.

#ifndef CHROME_BROWSER_SUMO_TOR_SUMO_TOR_PROFILE_H_
#define CHROME_BROWSER_SUMO_TOR_SUMO_TOR_PROFILE_H_

#include <memory>
#include <string>

#include "chrome/browser/profiles/profile.h"

class GURL;

namespace net {
class ProxyConfigService;
}

namespace sumo_tor {

inline constexpr char kTorProfileIdPrefix[] = "Tor::";

bool IsTorProfileId(const Profile::OTRProfileID& id);

// The site a Tor window's connections for `url`'s page carry as their SOCKS
// username (its registrable domain, like net/socket/socks_connect_job.cc):
// Tor keeps each site on its own circuits.
std::string TorCircuitSite(const GURL& url);
bool IsTorProfile(const Profile* profile);

// The Tor profile of `profile`'s original profile, created when needed with
// the Tor settings. Only once tor's SOCKS port is known (its proxy is fixed
// when the profile's network context is made). Stops tor when the last Tor
// profile goes away (its last window closed).
Profile* GetOrCreateTorProfile(Profile* profile);

// The proxy of every Tor profile: SOCKS5 to the local tor, never direct.
std::unique_ptr<net::ProxyConfigService> CreateTorProxyConfigService();

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_SUMO_TOR_SUMO_TOR_PROFILE_H_
