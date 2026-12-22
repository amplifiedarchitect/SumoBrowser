// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_SUMO_LINK_SUMO_TRAY_HOST_H_
#define CHROME_BROWSER_UI_SUMO_LINK_SUMO_TRAY_HOST_H_

#include <utility>

#include "base/functional/callback.h"
#include "build/build_config.h"

namespace sumo_link_tray {

// Whether this desktop shows tray icons right now. Windows always does, and
// `callback` runs before this returns. A Linux desktop may not (GNOME without
// its AppIndicator extension), and Chromium's StatusTray hands out an icon
// there all the same, so the desktop is asked: a StatusNotifierWatcher with a
// host on D-Bus, or an X11 tray. `callback` runs later, on this thread, with
// false if the desktop doesn't answer in time.
#if BUILDFLAG(IS_LINUX)
void CheckTrayHost(base::OnceCallback<void(bool has_tray)> callback);
#else
inline void CheckTrayHost(base::OnceCallback<void(bool has_tray)> callback) {
  std::move(callback).Run(true);
}
#endif

}  // namespace sumo_link_tray

#endif  // CHROME_BROWSER_UI_SUMO_LINK_SUMO_TRAY_HOST_H_
