diff --git a/chrome/browser/themes/theme_service.cc b/chrome/browser/themes/theme_service.cc
index 02a4703ba07d9a13e5598ecdec3169cce0e06c87..36e086cc9251da927617aea5c14ba5a965d0eb32 100644
--- a/chrome/browser/themes/theme_service.cc
+++ b/chrome/browser/themes/theme_service.cc
@@ -33,6 +33,7 @@
 #include "base/trace_event/trace_event.h"
 #include "build/build_config.h"
 #include "chrome/browser/browser_process.h"
+#include "chrome/browser/sumo/core/sumo_prefs.h"
 #include "chrome/browser/infobars/browser_infobar_manager.h"
 #include "chrome/browser/infobars/infobar_features.h"
 #include "chrome/browser/infobars/infobar_spec.h"
@@ -389,6 +390,9 @@ void ThemeService::Init() {
 #endif
   }
 
+  // Seed the Sumo default before ThemeService builds its initial theme.
+  // SyncDefaultTheme only seeds the color while its preference is default.
+  sumo::SyncDefaultTheme(profile_->GetPrefs());
   InitFromPrefs();
 
   // ThemeObserver should be constructed before calling
