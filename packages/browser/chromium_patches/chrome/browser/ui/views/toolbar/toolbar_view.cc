diff --git a/chrome/browser/ui/views/toolbar/toolbar_view.cc b/chrome/browser/ui/views/toolbar/toolbar_view.cc
index 6c8c3d3fb1d2fe0a93961042fe65b1f1e6a941ec..d0c02af66ca8f7a96528b3de5b60a1c043594500 100644
--- a/chrome/browser/ui/views/toolbar/toolbar_view.cc
+++ b/chrome/browser/ui/views/toolbar/toolbar_view.cc
@@ -23,6 +23,8 @@
 #include "build/build_config.h"
 #include "chrome/app/chrome_command_ids.h"
 #include "chrome/browser/actor/ui/actor_ui_metrics.h"
+#include "chrome/browser/buildflags.h"
+#include "chrome/browser/sumo/customization/customization_pref_names.h"
 #include "chrome/browser/command_updater.h"
 #include "chrome/browser/glic/browser_ui/activity_list_bubble/glic_activity_list_bubble.h"
 #include "chrome/browser/glic/browser_ui/activity_list_bubble/glic_activity_list_bubble_controller.h"
@@ -177,6 +179,10 @@
 #include "ui/aura/window_occlusion_tracker.h"
 #endif
 
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+#include "chrome/browser/ui/views/toolbar/sumo_update_button.h"
+#endif
+
 using base::UserMetricsAction;
 using content::WebContents;
 
@@ -416,7 +422,14 @@ void ToolbarView::Init() {
   // profile (only regular and incognito profiles host extensions).
   if (!browser_->GetProfile()->IsGuestSession() &&
       !features::IsWebUIExtensionsContainerEnabled()) {
-    extensions_container = std::make_unique<ExtensionsToolbarDesktop>(browser_);
+    // Sumo: with sumo.show_extensions_toolbar off, e.g. forced by
+    // --disable-sumo-features=ExtensionsToolbar, use the auto-hide mode of
+    // web-app windows. The area then appears only while an extension popup or
+    // the extensions menu needs it, so popups keep their anchor.
+    extensions_container = std::make_unique<ExtensionsToolbarDesktop>(
+        browser_, prefs->GetBoolean(sumo::prefs::kShowExtensionsToolbar)
+                      ? ExtensionsToolbarDesktop::DisplayMode::kNormal
+                      : ExtensionsToolbarDesktop::DisplayMode::kAutoHide);
 
     toolbar_divider = std::make_unique<ToolbarDivider>();
   }
@@ -606,6 +619,12 @@ void ToolbarView::Init() {
     avatar_ = AddChildView(std::make_unique<AvatarToolbarButton>(browser_));
     bool show_avatar_toolbar_button =
         AvatarToolbarButtonInterface::CanShowForProfile(browser_->GetProfile());
+    // Sumo: sumo.show_avatar_button can hide it, e.g. forced off by
+    // --disable-sumo-features=AvatarButton. Nothing changes the avatar's
+    // visibility after this, so reading the pref once per window is enough.
+    if (!prefs->GetBoolean(sumo::prefs::kShowAvatarButton)) {
+      show_avatar_toolbar_button = false;
+    }
     avatar_->SetVisible(show_avatar_toolbar_button);
   }
 
@@ -617,6 +636,11 @@ void ToolbarView::Init() {
     overflow_button_->SetVisible(false);
   }
 
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+  sumo_update_button_ =
+      AddChildView(std::make_unique<SumoUpdateButton>(browser_));
+#endif
+
   // WebUI app menu button handles these internally, so no need to set these
   // properties here, and the control is added as part of the WebUI toolbar.
   if (!features::IsWebUIAppMenuButtonEnabled()) {
@@ -1796,6 +1820,9 @@ void ToolbarView::LayoutCommon() {
     }
     SetRefreshMargins(app_menu_button_, expanded);
   }
+  if (sumo_update_button_) {
+    SetRefreshMargins(sumo_update_button_, /*expanded=*/true);
+  }
 
   // The margins of the `avatar_` uses the same constants as the
   // `app_menu_button_`.
