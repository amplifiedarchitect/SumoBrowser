diff --git a/chrome/browser/ui/browser_window/internal/browser_window_features.cc b/chrome/browser/ui/browser_window/internal/browser_window_features.cc
index b6230cf12dd581e2a540fa191ce4297f97009595..77f1e3a53e3a03460a1416f67c191d93a49f0f09 100644
--- a/chrome/browser/ui/browser_window/internal/browser_window_features.cc
+++ b/chrome/browser/ui/browser_window/internal/browser_window_features.cc
@@ -164,6 +164,7 @@
 #include "chrome/browser/ui/views/side_panel/reading_list/reading_list_side_panel_coordinator.h"
 #include "chrome/browser/ui/views/side_panel/side_panel_coordinator.h"
 #include "chrome/browser/ui/views/side_panel/tabs_from_other_devices/tabs_from_other_devices_side_panel_coordinator.h"
+#include "chrome/browser/ui/views/side_panel/third_party_llm/third_party_llm_panel_coordinator.h"
 #include "chrome/browser/ui/views/tabs/groups/recent_activity_bubble_dialog_view.h"
 #include "chrome/browser/ui/views/tabs/tab_strip_action_container.h"
 #include "chrome/browser/ui/views/toolbar/chrome_labs/chrome_labs_coordinator.h"
@@ -568,6 +569,12 @@ void BrowserWindowFeatures::Init(BrowserWindowInterface* browser) {
               browser, tab_strip_model_),
           browser->GetUnownedUserDataHost());
 
+  if (base::FeatureList::IsEnabled(features::kThirdPartyLlmPanel)) {
+    third_party_llm_panel_coordinator_ =
+        std::make_unique<ThirdPartyLlmPanelCoordinator>(
+            profile, browser->GetTabStripModel());
+  }
+
   translate_bubble_controller_ =
       GetUserDataFactory().CreateInstance<TranslateBubbleController>(
           *browser, browser, browser_actions_->root_action_item());
@@ -970,6 +977,14 @@ void BrowserWindowFeatures::InitPostWindowConstruction(
       GetUserDataFactory().CreateInstance<ReadingListSidePanelCoordinator>(
           *browser, browser, profile);
 
+  // Sumo: the LLM panel's entry. Side panel entries register once the side
+  // panel exists; there is no global entry list to add it to.
+  if (third_party_llm_panel_coordinator_ &&
+      !webui_browser::IsWebUIBrowserEnabled()) {
+    third_party_llm_panel_coordinator_->CreateAndRegisterEntry(
+        side_panel_registry_.get());
+  }
+
   if (browser_view) {
     skills_ui_window_controller_ =
         std::make_unique<skills::SkillsUiWindowController>(browser_);
