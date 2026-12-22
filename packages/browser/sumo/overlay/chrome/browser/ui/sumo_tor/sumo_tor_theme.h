// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The look of Tor windows: the tab bar is Sumo's dark blue with
// an onion pattern, so a Tor window never looks like a normal or Incognito
// one. BrowserWidget takes both hooks: its color provider key carries
// TorWindowTheme() (frame, toolbar and tab colors) and its theme provider is
// TorThemeProvider() (the pattern as the frame and tab background image, the
// path an installed theme's frame image takes).

#ifndef CHROME_BROWSER_UI_SUMO_TOR_SUMO_TOR_THEME_H_
#define CHROME_BROWSER_UI_SUMO_TOR_SUMO_TOR_THEME_H_

#include "ui/color/color_provider_key.h"

class Profile;

namespace ui {
class ThemeProvider;
}

namespace sumo_tor {

// The colors of every Tor window (one instance, shared).
ui::ColorProviderKey::ThemeInitializerSupplier* TorWindowTheme();

// `base` with the onion pattern as the frame and tab background images. Owned
// by `tor_profile`, made on first use.
const ui::ThemeProvider& TorThemeProvider(Profile* tor_profile,
                                          const ui::ThemeProvider& base);

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_UI_SUMO_TOR_SUMO_TOR_THEME_H_
