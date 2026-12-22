diff --git a/chrome/browser/chrome_browser_application_mac.mm b/chrome/browser/chrome_browser_application_mac.mm
index f21cdbd36b1dc3e3e6cbc11743af45643295f242..ce7645f65017481897f022c160003c4680ab9b84 100644
--- a/chrome/browser/chrome_browser_application_mac.mm
+++ b/chrome/browser/chrome_browser_application_mac.mm
@@ -7,12 +7,15 @@
 #include "base/apple/foundation_util.h"
 #include "base/check.h"
 #include "base/command_line.h"
+#include "base/logging.h"
 #import "base/mac/mac_util.h"
 #include "base/message_loop/message_pump_apple.h"
 #include "base/observer_list.h"
 #include "base/trace_event/trace_event.h"
 #import "chrome/browser/app_controller_mac.h"
+#include "chrome/browser/sumo/core/sumo_switches.h"
 #import "chrome/browser/mac/exception_processor.h"
+#import "chrome/browser/ui/cocoa/dock_icon.h"
 #include "chrome/browser/ui/cocoa/l10n_util.h"
 #include "chrome/common/chrome_switches.h"
 #import "components/crash/core/common/objc_zombie.h"
@@ -45,6 +48,50 @@ void CancelTerminate() {
 
 }  // namespace chrome_browser_application_mac
 
+namespace {
+
+struct SumoDockIconVariant {
+  const char* name;
+  int rgb;
+};
+
+constexpr SumoDockIconVariant kSumoDockIconVariants[] = {
+    {"dev", 0x10b981},
+    {"alpha", 0xd946ef},
+    {"beta", 0x06b6d4},
+};
+
+NSColor* SumoDockIconColor(int rgb) {
+  return [NSColor colorWithSRGBRed:((rgb >> 16) & 0xff) / 255.0
+                             green:((rgb >> 8) & 0xff) / 255.0
+                              blue:(rgb & 0xff) / 255.0
+                             alpha:1];
+}
+
+void ApplySumoDockIconVariant() {
+  const base::CommandLine* command_line =
+      base::CommandLine::ForCurrentProcess();
+  if (!command_line->HasSwitch(sumo::kDockIcon)) {
+    return;
+  }
+
+  const std::string value =
+      command_line->GetSwitchValueASCII(sumo::kDockIcon);
+  for (const auto& variant : kSumoDockIconVariants) {
+    if (value == variant.name) {
+      DockIcon* dock_icon = [DockIcon sharedDockIcon];
+      [dock_icon setDockIconVariantColor:SumoDockIconColor(variant.rgb)];
+      [dock_icon updateIcon];
+      return;
+    }
+  }
+
+  LOG(WARNING) << "sumo: Ignoring unsupported --" << sumo::kDockIcon
+               << "=" << value << " (expected dev, alpha, or beta)";
+}
+
+}  // namespace
+
 @interface BrowserCrApplication () <NativeEventProcessor> {
   // A counter for enhanced user interface enable (+1) and disable (-1)
   // requests.
@@ -123,6 +170,8 @@ void CancelTerminate() {
                  "BrowserCrApplication::DrainPostFinishLaunchingTasks");
     base::message_pump_apple::DrainPostFinishLaunchingTasks();
   }
+
+  ApplySumoDockIconVariant();
 }
 
 - (void)observeValueForKeyPath:(NSString*)keyPath
