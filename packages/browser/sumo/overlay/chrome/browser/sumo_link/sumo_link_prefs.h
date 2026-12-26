// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_LINK_SUMO_LINK_PREFS_H_
#define CHROME_BROWSER_SUMO_LINK_SUMO_LINK_PREFS_H_

#include "url/gurl.h"

class PrefRegistrySimple;
class PrefService;

// SumoLink: the phone's encrypted way to
// this PC's AI model and sync, through sumo-link.exe and its own tor.
namespace sumo_link {

// Local State, off by default. On: sumo-link runs while Sumo does (a window
// or the tray). Off: nothing of SumoLink runs.
inline constexpr char kEnabledPref[] = "sumo.link.enabled";

// Local State, on by default: while SumoLink is on, closing Sumo's last
// window keeps Sumo running in the system tray (chrome/browser/ui/sumo_link/
// sumo_link_tray.h), so the phone's assistant keeps reaching this computer.
inline constexpr char kTrayOnClosePref[] = "sumo.link.tray_on_close";
// Local State, on by default: the notice shown when Sumo goes to the tray.
// Its "Don't show this again" turns it off.
inline constexpr char kTrayNoticePref[] = "sumo.link.tray_notice";

// Local State, on by default: while SumoLink and its tray setting are on, Sumo
// starts with the computer, into the tray with no window, so the phone reaches
// this computer after a restart too. A Mac has no tray setting: SumoLink alone.
inline constexpr char kStartAtLoginPref[] = "sumo.link.start_at_login";
// Local State, written by SumoLinkManager: that setting is on and Windows keeps
// Sumo's startup task off (the Store package only). The settings page says so;
// clearing it makes the manager ask Windows again.
inline constexpr char kStartBlockedPref[] = "sumo.link.start_blocked";
// Local State, written by SumoLinkManager from sumo-link's control.json while
// it runs (0 / "" otherwise): the settings page calls /control/* with them.
inline constexpr char kControlPortPref[] = "sumo.link.control_port";
inline constexpr char kControlTokenPref[] = "sumo.link.control_token";
// The desktop's sync URL is http://127.0.0.1:<sync_port>/v2.
inline constexpr char kSyncPortPref[] = "sumo.link.sync_port";

// The login entry's mark: with --no-startup-window, this start goes to the
// system tray, or ends when there is no tray to go to.
inline constexpr char kStartInTraySwitch[] = "sumo-start-in-tray";

// Tests only: write the login entry under HKCU\<value> instead of the Run key,
// so a test never adds a real login item (value must start with "Software\").
inline constexpr char kTestRunKeySwitch[] = "sumo-link-test-run-key";

void RegisterLocalStatePrefs(PrefRegistrySimple* registry);

// The browser's sync server: sumo-link's local sync listener while it runs
// (http://127.0.0.1:<kSyncPortPref>/v2), otherwise an invalid URL. Read each
// time the sync engine starts (SyncServiceImpl::InitParams).
GURL GetSyncServiceURL(const PrefService* local_state);

}  // namespace sumo_link

#endif  // CHROME_BROWSER_SUMO_LINK_SUMO_LINK_PREFS_H_
