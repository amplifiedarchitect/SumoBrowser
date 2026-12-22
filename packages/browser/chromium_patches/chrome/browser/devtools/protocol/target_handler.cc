diff --git a/chrome/browser/devtools/protocol/target_handler.cc b/chrome/browser/devtools/protocol/target_handler.cc
index 9a1eed712720449b3c0f91976e0d4c521059511e..2c508d84840a91d594cd5a38475c2ef1eb50042c 100644
--- a/chrome/browser/devtools/protocol/target_handler.cc
+++ b/chrome/browser/devtools/protocol/target_handler.cc
@@ -11,7 +11,9 @@
 #include "chrome/browser/devtools/chrome_devtools_manager_delegate.h"
 #include "chrome/browser/devtools/devtools_browser_context_manager.h"
 #include "chrome/browser/profiles/profile.h"
+#include "chrome/browser/browser_process.h"
 #include "chrome/browser/profiles/profile_manager.h"
+#include "chrome/browser/sumo_privacy/sumo_automation_tab_limit.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_features.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
@@ -112,6 +114,13 @@ protocol::Response TargetHandler::CreateTarget(
     std::optional<bool> hidden,
     std::optional<bool> focus,
     std::string* out_target_id) {
+  // Sumo: automation may open only a few tabs at a time, so a looping agent
+  // cannot open tabs until the PC runs out of memory.
+  if (std::optional<std::string> refusal =
+          sumo_privacy::CheckAutomationTabOpen(
+              g_browser_process->local_state())) {
+    return protocol::Response::ServerError(*refusal);
+  }
   if (hidden.value_or(false)) {
     // Rely on web contents implementation.
     return protocol::Response::FallThrough();
@@ -152,6 +161,17 @@ protocol::Response TargetHandler::CreateTarget(
     }
   }
 
+  // Explicit regular contexts are now discoverable without opening a window
+  // through the profile picker. Enforce its lock/policy checks here as well as
+  // in Browser.createWindow; Navigate's creation-status check omits the lock.
+  if (browser_context_id.has_value() && profile->IsRegularProfile() &&
+      !profile->IsOffTheRecord() &&
+      !DevToolsBrowserContextManager::GetInstance()
+           .CanCreateRegularProfileWindow(profile)) {
+    return protocol::Response::ServerError(
+        "Profile policy does not allow a regular window");
+  }
+
   bool create_new_window = new_window.value_or(false);
   const bool should_focus = focus.value_or(!background.value_or(false));
   const bool create_in_background =
