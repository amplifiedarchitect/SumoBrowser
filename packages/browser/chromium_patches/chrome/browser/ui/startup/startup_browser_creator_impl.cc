diff --git a/chrome/browser/ui/startup/startup_browser_creator_impl.cc b/chrome/browser/ui/startup/startup_browser_creator_impl.cc
index 23a56131e3f17654eec61d54b9fdc8577657e1c4..f0a1e6db787d3ce8e09c71753188feb7d2c04eeb 100644
--- a/chrome/browser/ui/startup/startup_browser_creator_impl.cc
+++ b/chrome/browser/ui/startup/startup_browser_creator_impl.cc
@@ -24,6 +24,7 @@
 #include "build/build_config.h"
 #include "chrome/browser/apps/platform_apps/install_chrome_app.h"
 #include "chrome/browser/browser_process.h"
+#include "chrome/browser/sumo_whats_new/sumo_whats_new.h"
 #include "chrome/browser/custom_handlers/protocol_handler_registry_factory.h"
 #include "chrome/browser/defaults.h"
 #include "chrome/browser/headless/headless_command_processor.h"
@@ -541,6 +542,9 @@ void StartupBrowserCreatorImpl::DetermineURLsAndLaunch(
         !SessionStartupPref::TypeIsManaged(profile_->GetPrefs()) &&
         !SessionStartupPref::TypeHasRecommendedValue(profile_->GetPrefs());
   }
+  // Sumo: Google's promotional tabs and its What's New page never open
+  // (Sumo's own What's New is its startup tab, not Chromium's).
+  promotions_enabled = false;
 
   const bool whats_new_enabled =
       whats_new::ShouldShowForState(local_state, promotions_enabled);
@@ -700,6 +704,16 @@ StartupBrowserCreatorImpl::DetermineStartupTabs(
       }
     }
 
+    // Sumo: its own What's New page where Chromium's was: never with a first
+    // run, the reset tab or command-line URLs, and never in incognito, guest or
+    // after a crash (those returned above).
+    if (is_first_run_ != chrome::startup::IsFirstRun::kYes &&
+        reset_tabs.empty() &&
+        sumo_whats_new::TakeStartupTabForThisLaunch(
+            g_browser_process->local_state())) {
+      tabs.emplace_back(GURL(chrome::kChromeUIWhatsNewURL));
+    }
+
     // If the user has set the preference indicating URLs to show on opening,
     // read and add those.
     StartupTabs prefs_tabs =
