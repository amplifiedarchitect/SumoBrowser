// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// "New Incognito window with Tor" (app menu, Alt+Shift+O, the agent tool): a
// browser window whose pages go through the Tor network. See sumo_tor_profile.h for the
// profile and its leak protections, sumo_tor_launcher.h for tor.exe.

#ifndef CHROME_BROWSER_UI_SUMO_TOR_SUMO_TOR_WINDOW_H_
#define CHROME_BROWSER_UI_SUMO_TOR_SUMO_TOR_WINDOW_H_

#include "base/functional/callback.h"
#include "base/functional/callback_helpers.h"

class GURL;
class Profile;

namespace content {
class WebContents;
}

namespace sumo_tor {

// Opens a Tor window for `profile` with `url` (its new tab page if empty).
// Starts tor when needed; the window opens as soon as tor's SOCKS port is known
// (about a second) and its first tab shows the connection progress until Tor
// is connected. `done` gets that tab, or null when tor could not start (the
// active tab of `profile`'s last window then says why).
void OpenTorWindow(
    Profile* profile,
    const GURL& url,
    base::OnceCallback<void(content::WebContents*)> done = base::NullCallback());

// "New Tor connection for this site": closes the circuits of the tab's site
// (sumo_tor_launcher.h), drops the Tor window's open connections and reloads
// the page, which then goes out through a new circuit and exit. `done` gets
// false when Tor is not connected.
void NewTorConnectionForSite(
    content::WebContents* contents,
    base::OnceCallback<void(bool)> done = base::NullCallback());

// In a regular or Incognito window, a .onion address cannot load: the tab
// offers to open it in a Tor window instead. Called for blocked .onion
// navigations (SumoOnionNavigationThrottle).
void OfferOnionInTorWindow(content::WebContents* contents, const GURL& url);

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_UI_SUMO_TOR_SUMO_TOR_WINDOW_H_
