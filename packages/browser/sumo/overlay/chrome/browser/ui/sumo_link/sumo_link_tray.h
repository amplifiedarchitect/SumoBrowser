// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_SUMO_LINK_SUMO_LINK_TRAY_H_
#define CHROME_BROWSER_UI_SUMO_LINK_SUMO_LINK_TRAY_H_

class BrowserWindowInterface;

namespace base {
class CommandLine;
}

// Sumo in the system tray: while SumoLink is on, closing Sumo's
// last window keeps Sumo running in the tray instead of quitting, so the
// phone's assistant keeps reaching this computer (its chats run on the agent
// server, which lives as long as the browser). Only while SumoLink is on and
// its "Keep Sumo running in the tray" setting is on (both Local State,
// sumo_link_prefs.h). Windows and Linux; a Mac app keeps running anyway.
//
// - A normal window with tabs is hidden, not closed: it comes back as it was.
//   Before that a notice says so, with "Turn this off in Settings" (opens
//   Settings > Advanced with the setting ringed) and "Don't show this again".
// - An Incognito or Tor window closes as always (its tabs and cookies end),
//   and so does a window whose last tab was closed; Sumo stays in the tray.
// - A Linux desktop may show no tray (sumo_tray_host.h). There the window is
//   minimized instead of hidden, the last window closing for good ends Sumo,
//   and a sign-in start opens a minimized window: Sumo never runs unseen.
// - The tray icon: a click brings Sumo back; its menu has Open Sumo, the
//   setting, and Quit Sumo. Launching Sumo again also brings it back.
// - Never for a quit (the menu's Exit, an update's restart, a system
//   shutdown), a program's close (sumo_close_warning::ScopedSkip), or a launch
//   made for automation (the agents' Sumo, tests).
namespace sumo_link_tray {

// Tests only: the tray works even in a launch made for automation.
inline constexpr char kForceSwitch[] = "sumo-force-link-tray";

// Called first when a window is about to close (UnloadController::
// HandleBeforeClose). True: the window stays (it went to the tray, or the
// notice is up), so the close ends here.
bool MaybeKeepInTray(BrowserWindowInterface* browser);

// Called when HandleBeforeClose lets `browser` close (an Incognito or Tor
// window, or one whose last tab closed). If no other Sumo window is on screen
// and the tray applies, Sumo keeps running in the tray instead of quitting.
void OnWindowClosing(BrowserWindowInterface* browser);

// Called once at startup. A start with no window (the login entry,
// sumo_link::kStartAtLoginPref) goes to the tray when the tray applies;
// when it doesn't, Sumo quits as any start with no window does.
void StartInTray(const base::CommandLine& command_line);
// A second launch of Sumo that opens nothing in particular (a shortcut, the
// taskbar) while Sumo sits in the tray: Sumo comes back. True if it did; the
// launch then does nothing else.
bool RestoreForLaunch(const base::CommandLine& command_line);

}  // namespace sumo_link_tray

#endif  // CHROME_BROWSER_UI_SUMO_LINK_SUMO_LINK_TRAY_H_
