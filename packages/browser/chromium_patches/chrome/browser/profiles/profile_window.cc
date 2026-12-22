diff --git a/chrome/browser/profiles/profile_window.cc b/chrome/browser/profiles/profile_window.cc
index 3e4cdd5bb147aa40d67356fd3b06f2ae3923a2a8..19ff074bb96e50ebb784dea2f69b345ca3bd290a 100644
--- a/chrome/browser/profiles/profile_window.cc
+++ b/chrome/browser/profiles/profile_window.cc
@@ -6,6 +6,9 @@
 
 #include <stddef.h>
 
+#include <utility>
+#include <vector>
+
 #include "base/command_line.h"
 #include "base/debug/stack_trace.h"
 #include "base/files/file_path.h"
@@ -87,7 +90,8 @@ void FindOrCreateNewWindowForProfile(
     chrome::startup::IsProcessStartup process_startup,
     chrome::startup::IsFirstRun is_first_run,
     bool always_create,
-    bool open_command_line_urls) {
+    bool open_command_line_urls,
+    std::vector<GURL> first_run_tabs) {
   CHECK(profile, base::NotFatalUntil::M162);
   TRACE_EVENT1("browser", "FindOrCreateNewWindowForProfile", "profile_path",
                profile->GetPath());
@@ -108,6 +112,9 @@ void FindOrCreateNewWindowForProfile(
   base::RecordAction(UserMetricsAction("NewWindow"));
   base::CommandLine command_line(base::CommandLine::NO_PROGRAM);
   StartupBrowserCreator browser_creator;
+  // Carry the picker's queued tabs into startup before the browser-created
+  // callback can clear the onboarding host and release its profile keep-alive.
+  browser_creator.AddFirstRunTabs(first_run_tabs);
 
 #if !BUILDFLAG(IS_CHROMEOS)
   if (open_command_line_urls) {
@@ -135,6 +142,18 @@ void OpenBrowserWindowForProfile(
     bool is_new_profile,
     bool open_command_line_urls,
     Profile* profile) {
+  OpenBrowserWindowForProfileWithFirstRunTabs(
+      std::move(callback), always_create, is_new_profile, open_command_line_urls,
+      profile, std::vector<GURL>());
+}
+
+void OpenBrowserWindowForProfileWithFirstRunTabs(
+    base::OnceCallback<void(BrowserWindowInterface*)> callback,
+    bool always_create,
+    bool is_new_profile,
+    bool open_command_line_urls,
+    Profile* profile,
+    std::vector<GURL> first_run_tabs) {
   CHECK_CURRENTLY_ON(BrowserThread::UI, base::NotFatalUntil::M162);
   TRACE_EVENT1("browser", "OpenBrowserWindowForProfile", "profile_path",
                profile->GetPath().AsUTF8Unsafe());
@@ -208,7 +227,8 @@ void OpenBrowserWindowForProfile(
   // Passing true for |always_create| means we won't duplicate the code that
   // tries to find a browser.
   profiles::FindOrCreateNewWindowForProfile(
-      profile, process_startup, is_first_run, true, open_command_line_urls);
+      profile, process_startup, is_first_run, true, open_command_line_urls,
+      std::move(first_run_tabs));
 }
 
 #if !BUILDFLAG(IS_ANDROID)
