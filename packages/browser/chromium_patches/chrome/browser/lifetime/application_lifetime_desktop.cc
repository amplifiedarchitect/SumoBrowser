diff --git a/chrome/browser/lifetime/application_lifetime_desktop.cc b/chrome/browser/lifetime/application_lifetime_desktop.cc
index 7b399c05797b8cc028c690bbaf4714c84e6e0287..4c4867a101a7e318cff2bc2894ddf2bbbe164e6b 100644
--- a/chrome/browser/lifetime/application_lifetime_desktop.cc
+++ b/chrome/browser/lifetime/application_lifetime_desktop.cc
@@ -34,6 +34,7 @@
 #include "chrome/browser/metrics/shutdown_watcher_helper.h"
 #include "chrome/browser/profiles/profile.h"
 #include "chrome/browser/profiles/profile_manager.h"
+#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"
 #include "chrome/browser/sessions/app_session_service_factory.h"
 #include "chrome/browser/sessions/exit_type_service.h"
 #include "chrome/browser/sessions/session_restore.h"
@@ -269,6 +270,9 @@ void TryToCloseBrowsersForProfile(
   GlobalBrowserCollection::GetInstance()->ForEach(
       [&](BrowserWindowInterface* browser) {
         if (matches_profile(browser) && browser->GetWindow()) {
+          // Sumo: a program's close (sign-out, a profile deleted or closed):
+          // no "Close all N tabs?" and never kept in the tray.
+          sumo_close_warning::ScopedSkip skip;
           browser->GetWindow()->Close();
         }
         return true;
@@ -622,6 +626,9 @@ void CloseAllBrowsersWithProfile(Profile* profile) {
   browser_collection->ForEach([profile](BrowserWindowInterface* browser) {
     if (browser->GetProfile()->GetOriginalProfile() ==
         profile->GetOriginalProfile()) {
+      // Sumo: a program's close (sign-out, a profile closing): no "Close all
+      // N tabs?" and never kept in the tray.
+      sumo_close_warning::ScopedSkip skip;
       browser->GetWindow()->Close();
     }
     return true;
