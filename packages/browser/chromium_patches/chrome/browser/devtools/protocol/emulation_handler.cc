diff --git a/chrome/browser/devtools/protocol/emulation_handler.cc b/chrome/browser/devtools/protocol/emulation_handler.cc
index 151d09803283268e0c60499397efc797548c32ad..6e148b2c8cd425f72501c8d7a4f96a714e77af7d 100644
--- a/chrome/browser/devtools/protocol/emulation_handler.cc
+++ b/chrome/browser/devtools/protocol/emulation_handler.cc
@@ -20,6 +20,7 @@
 #include "chrome/browser/infobars/infobar_features.h"
 #include "chrome/browser/ui/startup/automation_infobar_delegate.h"
 #include "components/infobars/content/content_infobar_manager.h"
+#include "components/performance_manager/public/decorators/page_live_state_decorator.h"
 #include "components/tabs/public/tab_interface.h"
 #include "ui/display/display.h"
 #include "ui/display/display_util.h"
@@ -131,10 +132,28 @@ EmulationHandler::EmulationHandler(content::DevToolsAgentHost* agent_host,
 }
 EmulationHandler::~EmulationHandler() {
   SetAutomationOverride(false);
+  SetFocusEmulationEnabled(false);
 }
 
 Response EmulationHandler::Disable() {
   SetAutomationOverride(false);
+  SetFocusEmulationEnabled(false);
+  return Response::FallThrough();
+}
+
+// Only the page's process priority; content's handler does the emulation. An
+// agent works in tabs that are not in front: at a background tab's priority
+// macOS all but stops the page's timers.
+Response EmulationHandler::SetFocusEmulationEnabled(bool enabled) {
+  content::WebContents* web_contents = agent_host_->GetWebContents();
+  if (web_contents && enabled != focus_emulation_enabled_) {
+    focus_emulation_enabled_ = enabled;
+    performance_manager::PageLiveStateDecorator::SetGlicActuationState(
+        web_contents,
+        enabled
+            ? performance_manager::GlicActuationState::kActuatingOnBackgroundTab
+            : performance_manager::GlicActuationState::kNone);
+  }
   return Response::FallThrough();
 }
 
