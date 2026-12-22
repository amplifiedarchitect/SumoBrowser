diff --git a/chrome/browser/ui/views/toolbar/browser_app_menu_button.cc b/chrome/browser/ui/views/toolbar/browser_app_menu_button.cc
index e0a1557cae79c1a97bb1fa1681dc7ed0cf45e375..fd3af19865c6e7069be6b3dc86357d3f4051edc2 100644
--- a/chrome/browser/ui/views/toolbar/browser_app_menu_button.cc
+++ b/chrome/browser/ui/views/toolbar/browser_app_menu_button.cc
@@ -12,6 +12,7 @@
 #include "base/task/single_thread_task_runner.h"
 #include "base/time/time.h"
 #include "build/branding_buildflags.h"
+#include "chrome/browser/buildflags.h"
 #include "chrome/browser/ui/layout_constants.h"
 #include "chrome/browser/ui/ui_features.h"
 #include "chrome/browser/ui/views/app_menu/action_app_menu.h"
@@ -210,6 +211,17 @@ SkColor BrowserAppMenuButton::GetForegroundColor(ButtonState state) const {
 }
 
 void BrowserAppMenuButton::UpdateTextAndHighlightColor() {
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+  // SumoUpdateButton says this, and its click opens the restart window.
+  if (type_and_severity_.type ==
+      AppMenuIconController::IconType::kUpgradeNotification) {
+    SetTooltipText(AppMenuIconController::GetIconTooltip(
+        AppMenuIconController::IconType::kNone,
+        AppMenuIconController::Severity::kNone));
+    SetHighlight(std::u16string(), std::nullopt);
+    return;
+  }
+#endif
   const std::u16string text = AppMenuIconController::GetIconLabel(
       type_and_severity_.type, type_and_severity_.severity);
   SetTooltipText(AppMenuIconController::GetIconTooltip(
