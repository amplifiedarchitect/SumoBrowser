diff --git a/chrome/browser/ui/tabs/tab_strip_model.cc b/chrome/browser/ui/tabs/tab_strip_model.cc
index c8c2b057b154e7c31cb04b627750198084647c0c..18bf85c40db6962eadabf55e113e8accf5169179 100644
--- a/chrome/browser/ui/tabs/tab_strip_model.cc
+++ b/chrome/browser/ui/tabs/tab_strip_model.cc
@@ -71,6 +71,7 @@
 #include "chrome/browser/ui/tabs/tab_enums.h"
 #include "chrome/browser/ui/tabs/tab_group_desktop.h"
 #include "chrome/browser/ui/tabs/tab_group_model.h"
+#include "chrome/browser/ui/tabs/sumo_close_group_hook.h"
 #include "chrome/browser/ui/tabs/tab_model.h"
 #include "chrome/browser/ui/tabs/tab_muted_utils.h"
 #include "chrome/browser/ui/tabs/tab_strip_focus_announcer.h"
@@ -1535,12 +1536,31 @@ void TabStripModel::CloseAllTabs() {
   CloseTabs(closing_tabs, TabCloseTypes::CLOSE_CREATE_HISTORICAL_TAB);
 }
 
+namespace sumo_tabs {
+namespace {
+CloseGroupHook g_close_group_hook = nullptr;
+}  // namespace
+
+void SetCloseGroupHook(CloseGroupHook hook) {
+  g_close_group_hook = hook;
+}
+
+CloseGroupHook GetCloseGroupHook() {
+  return g_close_group_hook;
+}
+}  // namespace sumo_tabs
+
 void TabStripModel::CloseAllTabsInGroup(const tab_groups::TabGroupId& group) {
   if (!group_model_ || !group_model_->ContainsTabGroup(group) ||
       IsEphemeralTabGroup(group)) {
     return;
   }
 
+  if (sumo_tabs::GetCloseGroupHook() &&
+      sumo_tabs::GetCloseGroupHook()(this, group)) {
+    return;
+  }
+
   if (selection_model_.focused_group() == group) {
     ExitFocusModeImpl(TabGroupFocusExitReason::kGroupClosed);
   }
