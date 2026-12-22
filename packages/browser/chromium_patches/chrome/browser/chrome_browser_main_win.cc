diff --git a/chrome/browser/chrome_browser_main_win.cc b/chrome/browser/chrome_browser_main_win.cc
index 8d24e9a11854f0f964a779c029e87d6bafc8e508..562078226f1c5b459767fb3a7ab184edd26e44c0 100644
--- a/chrome/browser/chrome_browser_main_win.cc
+++ b/chrome/browser/chrome_browser_main_win.cc
@@ -60,6 +60,7 @@
 #include "chrome/browser/browser_process.h"
 #include "chrome/browser/device_reauth/win/authenticator_win.h"
 #include "chrome/browser/device_reauth/win/device_auth_availability_checker_win.h"
+#include "chrome/browser/buildflags.h"
 #include "chrome/browser/first_run/first_run.h"
 #include "chrome/browser/first_run/upgrade_util.h"
 #include "chrome/browser/first_run/upgrade_util_win.h"
@@ -139,6 +140,10 @@
 #include "chrome/browser/platform_experience/installer/installer_win.h"
 #endif  // BUILDFLAG(GOOGLE_CHROME_BRANDING)
 
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+#include "chrome/browser/sumo_update/browser_updater.h"
+#endif  // BUILDFLAG(ENABLE_SUMO_UPDATER)
+
 namespace {
 
 constexpr base::TimeDelta kCacheBiometricsAvailabilityDelay = base::Seconds(30);
@@ -723,6 +728,11 @@ int ChromeBrowserMainPartsWin::PostCreateThreads() {
 }
 
 void ChromeBrowserMainPartsWin::PostMainMessageLoopRun() {
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+  // While the network and the task system are still there.
+  sumo_update::BrowserUpdater::GetInstance().Stop();
+#endif
+
   base::ImportantFileWriterCleaner::GetInstance().Stop();
 
   ChromeBrowserMainParts::PostMainMessageLoopRun();
@@ -783,6 +793,11 @@ void ChromeBrowserMainPartsWin::PostBrowserStart() {
 
   InitializeChromeElf();
 
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+  // Sumo's updater: its first check runs behind a visible browser.
+  sumo_update::BrowserUpdater::GetInstance().Start();
+#endif
+
 #if BUILDFLAG(USE_GOOGLE_UPDATE_INTEGRATION)
   if constexpr (kShouldRecordActiveUse) {
     did_run_updater_.emplace();
