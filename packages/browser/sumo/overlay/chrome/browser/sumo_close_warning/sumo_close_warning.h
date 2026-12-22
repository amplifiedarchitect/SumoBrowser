// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_CLOSE_WARNING_SUMO_CLOSE_WARNING_H_
#define CHROME_BROWSER_SUMO_CLOSE_WARNING_SUMO_CLOSE_WARNING_H_

namespace user_prefs {
class PrefRegistrySyncable;
}

// Closing a window with several tabs asks first ("Close all 3 tabs?", with
// "Don't ask me again"), as Brave and Edge do; Chromium itself never asks.
namespace sumo_close_warning {

// Profile pref, on by default. The dialog's "Don't ask me again" and the switch
// in Settings > Advanced turn it off.
inline constexpr char kEnabledPref[] = "sumo.close_warning.enabled";

// Tests only: ask even in a launch made for automation. Such a launch never
// asks otherwise: the agents close their own windows.
inline constexpr char kForceSwitch[] = "sumo-force-close-warning";

void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry);

// A launch made for automation (the agents' Sumo, tests: remote debugging,
// headless, enable-automation, test-type). It closes its own windows, so
// nothing asks before a close and nothing goes to the tray.
bool IsAutomationLaunch();

// While one lives, a window closed on this thread does not ask: the close is a
// program's (an extension's windows.remove, the agents' Browser.closeWindow),
// not the person's at the window.
class ScopedSkip {
 public:
  ScopedSkip();
  ScopedSkip(const ScopedSkip&) = delete;
  ScopedSkip& operator=(const ScopedSkip&) = delete;
  ~ScopedSkip();

  static bool IsActive();
};

}  // namespace sumo_close_warning

#endif  // CHROME_BROWSER_SUMO_CLOSE_WARNING_SUMO_CLOSE_WARNING_H_
