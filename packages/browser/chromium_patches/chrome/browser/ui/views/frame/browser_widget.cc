diff --git a/chrome/browser/ui/views/frame/browser_widget.cc b/chrome/browser/ui/views/frame/browser_widget.cc
index 9cf7eea938627887a2c8ee5c0fa064421aad062d..c9624f670a3f682eab7bb4ecd798030bc0bf14ad 100644
--- a/chrome/browser/ui/views/frame/browser_widget.cc
+++ b/chrome/browser/ui/views/frame/browser_widget.cc
@@ -14,6 +14,7 @@
 #include "build/build_config.h"
 #include "chrome/browser/app_mode/app_mode_utils.h"
 #include "chrome/browser/profiles/profile.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
 #include "chrome/browser/themes/custom_theme_supplier.h"
 #include "chrome/browser/themes/theme_service.h"
 #include "chrome/browser/themes/theme_service_factory.h"
@@ -21,6 +22,7 @@
 #include "chrome/browser/ui/browser_manager_service.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_features.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
+#include "chrome/browser/ui/sumo_tor/sumo_tor_theme.h"
 #include "chrome/browser/ui/browser_window_state.h"
 #include "chrome/browser/ui/immersive/immersive_mode_controller.h"
 #include "chrome/browser/ui/sessions/session_service_browser_helper.h"
@@ -387,11 +389,21 @@ const ui::ThemeProvider* BrowserWidget::GetBaseThemeProvider() const {
                          app_controller->AppUsesWindowControlsOverlay())) {
     return app_controller->GetThemeProvider();
   }
+  // Sumo: Tor windows paint the onion pattern as their frame image.
+  if (sumo_tor::IsTorProfile(browser->GetProfile())) {
+    return &sumo_tor::TorThemeProvider(
+        browser->GetProfile(),
+        ThemeService::GetThemeProviderForProfile(browser->GetProfile()));
+  }
   return &ThemeService::GetThemeProviderForProfile(browser->GetProfile());
 }
 
 ui::ColorProviderKey::ThemeInitializerSupplier* BrowserWidget::GetCustomTheme()
     const {
+  // Sumo: Tor windows have their own colors (dark blue tab bar).
+  if (sumo_tor::IsTorProfile(browser_view_->browser()->GetProfile())) {
+    return sumo_tor::TorWindowTheme();
+  }
   // Do not return any custom theme if this is an incognito browser, an
   // enterprise isolated mode browser, or if there is a user color override
   // (e.g. Focus Mode).
