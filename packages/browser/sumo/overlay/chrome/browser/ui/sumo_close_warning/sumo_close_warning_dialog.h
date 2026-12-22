// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_SUMO_CLOSE_WARNING_SUMO_CLOSE_WARNING_DIALOG_H_
#define CHROME_BROWSER_UI_SUMO_CLOSE_WARNING_SUMO_CLOSE_WARNING_DIALOG_H_

#include "base/functional/callback_forward.h"

class BrowserWindowInterface;

namespace sumo_close_warning {

// Whether closing `browser` now asks first: a normal window with two or more
// tabs, the setting on, and the person closing it (not a quit of the whole app,
// a system shutdown, a program's close or a launch made for automation).
bool ShouldAsk(BrowserWindowInterface* browser);

// Asks "Close all N tabs?" with "Don't ask me again" over the window. `done`
// runs once: true for "Close all", false for Cancel, Esc or the dialog going
// away. "Don't ask me again" counts when the answer is "Close all".
void Ask(BrowserWindowInterface* browser, base::OnceCallback<void(bool)> done);

}  // namespace sumo_close_warning

#endif  // CHROME_BROWSER_UI_SUMO_CLOSE_WARNING_SUMO_CLOSE_WARNING_DIALOG_H_
