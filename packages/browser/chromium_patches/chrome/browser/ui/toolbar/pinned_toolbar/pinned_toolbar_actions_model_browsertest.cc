diff --git a/chrome/browser/ui/toolbar/pinned_toolbar/pinned_toolbar_actions_model_browsertest.cc b/chrome/browser/ui/toolbar/pinned_toolbar/pinned_toolbar_actions_model_browsertest.cc
index b37695c800b466dd4bffc0a7fcbc54cb507904e7..517cc25deb08bdc650763162f1427a3fffd2cfe8 100644
--- a/chrome/browser/ui/toolbar/pinned_toolbar/pinned_toolbar_actions_model_browsertest.cc
+++ b/chrome/browser/ui/toolbar/pinned_toolbar/pinned_toolbar_actions_model_browsertest.cc
@@ -9,6 +9,7 @@
 #include "base/test/scoped_feature_list.h"
 #include "chrome/browser/glic/public/features.h"
 #include "chrome/browser/ttc/core/features.h"
+#include "chrome/browser/sumo/core/sumo_prefs.h"
 #include "chrome/browser/ui/actions/chrome_action_id.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
 #include "chrome/browser/ui/toolbar/pinned_toolbar/pinned_toolbar_actions_model_factory.h"
@@ -16,6 +17,7 @@
 #include "chrome/common/pref_names.h"
 #include "chrome/test/base/in_process_browser_test.h"
 #include "chrome/test/base/testing_profile.h"
+#include "components/prefs/pref_service.h"
 #include "content/public/test/browser_test.h"
 #include "testing/gtest/include/gtest/gtest.h"
 #include "ui/actions/action_id.h"
@@ -441,5 +443,20 @@ IN_PROC_BROWSER_TEST_F(PinnedToolbarActionsModelWithSmartSelectionBrowserTest,
   EXPECT_FALSE(model()->Contains(kActionGlicSmartSelectionToolbar));
 }
 
+IN_PROC_BROWSER_TEST_F(PinnedToolbarActionsModelBrowserTest,
+                       SumoAssistantVisibilityPrefControlsPinnedState) {
+  PrefService* prefs = browser()->profile()->GetPrefs();
+  EXPECT_TRUE(prefs->GetBoolean(sumo::prefs::kShowAssistant));
+
+  model()->EnsureAlwaysPinnedActions();
+  EXPECT_TRUE(model()->Contains(kActionSumoAgent));
+
+  prefs->SetBoolean(sumo::prefs::kShowAssistant, false);
+  EXPECT_FALSE(model()->Contains(kActionSumoAgent));
+
+  prefs->SetBoolean(sumo::prefs::kShowAssistant, true);
+  EXPECT_TRUE(model()->Contains(kActionSumoAgent));
+}
+
 // TODO(dljames): Write tests for guest and incognito mode profile that check
 // that we cannot modify the model at all.
