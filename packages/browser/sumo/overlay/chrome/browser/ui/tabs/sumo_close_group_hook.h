// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Sumo: a hook in TabStripModel::CloseAllTabsInGroup, so a
// group with a running assistant task asks before it closes. Kept out of
// tab_strip_model.h, which half the browser includes.

#ifndef CHROME_BROWSER_UI_TABS_SUMO_CLOSE_GROUP_HOOK_H_
#define CHROME_BROWSER_UI_TABS_SUMO_CLOSE_GROUP_HOOK_H_

class TabStripModel;

namespace tab_groups {
class TabGroupId;
}

namespace sumo_tabs {

// Returns true when it took the close over: it closes the group itself after
// the user's OK, and does nothing on Cancel.
using CloseGroupHook = bool (*)(TabStripModel* model,
                                const tab_groups::TabGroupId& group);

void SetCloseGroupHook(CloseGroupHook hook);
CloseGroupHook GetCloseGroupHook();

}  // namespace sumo_tabs

#endif  // CHROME_BROWSER_UI_TABS_SUMO_CLOSE_GROUP_HOOK_H_
