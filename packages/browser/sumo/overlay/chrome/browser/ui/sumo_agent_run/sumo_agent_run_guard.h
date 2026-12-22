// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Sumo: closing a tab that an assistant is attached to
// asks first: "This tab has an assistant running. Closing it will stop the
// current run. Close anyway?" The agent server names those tabs (the tabs a
// running turn's chat panel is in) through CDP Browser.setAgentRunTabs; it
// sends the full list each time it changes and an empty one when no turn
// runs. On "Close anyway" the tab closes and the agent server stops the run
// cleanly (its thread is kept, and Try again goes on from it).
//
// The question is Chromium's own tab-close hook (UnloadController::
// TabUnloadHandler, the one Chromium's actor uses), so it also covers Ctrl+W,
// the tab's X, the tab menu and a window close with such a tab. A launch for
// automation never asks (sumo_close_warning::IsAutomationLaunch), unless
// --sumo-force-close-warning is given (the test).
//
// Closing a whole group that holds such a tab asks once for the group
// "Stop task and close" stops the run and closes every tab
// of the group; "Keep group" keeps them all. The hook is in TabStripModel::
// CloseAllTabsInGroup (ui/tabs/sumo_close_group_hook.h), so the group menu,
// its keyboard command and saved groups all ask.

#ifndef CHROME_BROWSER_UI_SUMO_AGENT_RUN_SUMO_AGENT_RUN_GUARD_H_
#define CHROME_BROWSER_UI_SUMO_AGENT_RUN_SUMO_AGENT_RUN_GUARD_H_

#include <memory>
#include <vector>

#include "chrome/browser/ui/unload_controller.h"

namespace content {
class WebContents;
}

namespace sumo_agent_run {

// Replaces the guarded tabs (Chrome tab ids, as CDP's getTabs reports them).
void SetGuardedTabs(const std::vector<int>& tab_ids);

// True when an assistant run is attached to this tab.
bool IsGuarded(content::WebContents* contents);

// The handler each window's UnloadController holds.
std::unique_ptr<UnloadController::TabUnloadHandler> CreateUnloadHandler();

}  // namespace sumo_agent_run

#endif  // CHROME_BROWSER_UI_SUMO_AGENT_RUN_SUMO_AGENT_RUN_GUARD_H_
