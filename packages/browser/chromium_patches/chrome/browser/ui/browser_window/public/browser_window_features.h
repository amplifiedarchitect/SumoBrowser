diff --git a/chrome/browser/ui/browser_window/public/browser_window_features.h b/chrome/browser/ui/browser_window/public/browser_window_features.h
index 89012e564ddd01281398f8823c93a183145e08d2..2e0c9f418dfe9d2d66ce7eeb2ae000591e979536 100644
--- a/chrome/browser/ui/browser_window/public/browser_window_features.h
+++ b/chrome/browser/ui/browser_window/public/browser_window_features.h
@@ -120,6 +120,7 @@ class TabStripModel;
 class TabStripServiceFeature;
 class TabsFromOtherDevicesSidePanelCoordinator;
 class ToastController;
+class ThirdPartyLlmPanelCoordinator;
 class ToastService;
 class TranslateController;
 class UnloadController;
@@ -309,6 +310,12 @@ class BrowserWindowFeatures {
   // Called exactly once to tear down state that depends on the window object.
   void TearDownPreBrowserWindowDestruction();
 
+  // Sumo owns this coordinator for the lifetime of the window. It is
+  // created in Init() only when the LLM panel feature is enabled.
+  ThirdPartyLlmPanelCoordinator* third_party_llm_panel_coordinator() {
+    return third_party_llm_panel_coordinator_.get();
+  }
+
   static ui::UserDataFactoryWithOwner<BrowserWindowInterface>&
   GetUserDataFactoryForTesting();
 
@@ -469,6 +476,8 @@ class BrowserWindowFeatures {
 
   std::unique_ptr<TabsFromOtherDevicesSidePanelCoordinator>
       tabs_from_other_devices_side_panel_coordinator_;
+  std::unique_ptr<ThirdPartyLlmPanelCoordinator>
+      third_party_llm_panel_coordinator_;
   std::unique_ptr<ToastService> toast_service_;
   // Must be destroyed before toast_service_, which owns its registry.
   std::unique_ptr<ToastController> toast_controller_;
