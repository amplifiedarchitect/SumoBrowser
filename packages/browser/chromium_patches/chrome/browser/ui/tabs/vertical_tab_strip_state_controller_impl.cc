diff --git a/chrome/browser/ui/tabs/vertical_tab_strip_state_controller_impl.cc b/chrome/browser/ui/tabs/vertical_tab_strip_state_controller_impl.cc
index 4eb92203f69338bab1a918655d530660cc3117f3..f02ec82e55bbd98d4a797cddcf44efea35e8161b 100644
--- a/chrome/browser/ui/tabs/vertical_tab_strip_state_controller_impl.cc
+++ b/chrome/browser/ui/tabs/vertical_tab_strip_state_controller_impl.cc
@@ -16,6 +16,7 @@
 #include "chrome/browser/profiles/profile.h"
 #include "chrome/browser/sessions/session_service.h"
 #include "chrome/browser/sessions/session_service_factory.h"
+#include "chrome/browser/sumo/core/sumo_prefs.h"
 #include "chrome/browser/ui/actions/actions_util.h"
 #include "chrome/browser/ui/actions/chrome_action_id.h"
 #include "chrome/browser/ui/browser_element_identifiers.h"
@@ -55,6 +56,8 @@ VerticalTabStripStateControllerImpl::VerticalTabStripStateControllerImpl(
       session_service_(session_service),
       session_id_(session_id),
       browser_window_(browser_window) {
+  sumo::SyncVerticalTabsPref(pref_service_);
+
   pref_change_registrar_.Init(pref_service_);
 
   is_vertical_tabs_enabled_ =
@@ -74,6 +77,16 @@ VerticalTabStripStateControllerImpl::VerticalTabStripStateControllerImpl(
           &VerticalTabStripStateControllerImpl::OnExpandOnHoverEnabledChanged,
           base::Unretained(this)));
 
+  pref_change_registrar_.Add(
+      sumo::prefs::kVerticalTabsEnabled,
+      base::BindRepeating(
+          [](PrefService* ps) {
+            ps->SetBoolean(
+                prefs::kVerticalTabsEnabled,
+                ps->GetBoolean(sumo::prefs::kVerticalTabsEnabled));
+          },
+          base::Unretained(pref_service_)));
+
   if (restored_state_collapsed.has_value()) {
     SetCollapsed(restored_state_collapsed.value());
   }
