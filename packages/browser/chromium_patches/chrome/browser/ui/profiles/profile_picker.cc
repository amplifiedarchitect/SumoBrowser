diff --git a/chrome/browser/ui/profiles/profile_picker.cc b/chrome/browser/ui/profiles/profile_picker.cc
index 2b773f5b66cfd443683081ef46f24ebf922d6c95..247512744f086fdd6554cfba6a0261255c06b828 100644
--- a/chrome/browser/ui/profiles/profile_picker.cc
+++ b/chrome/browser/ui/profiles/profile_picker.cc
@@ -5,12 +5,15 @@
 #include "chrome/browser/ui/profiles/profile_picker.h"
 
 #include <string>
+#include <utility>
+#include <vector>
 
 #include "base/check_deref.h"
 #include "base/command_line.h"
 #include "base/containers/flat_set.h"
 #include "base/feature_list.h"
 #include "base/logging.h"
+#include "base/no_destructor.h"
 #include "chrome/browser/browser_process.h"
 #include "chrome/browser/profiles/profile.h"
 #include "chrome/browser/profiles/profile_manager.h"
@@ -31,6 +34,11 @@ namespace {
 
 bool g_open_command_line_urls_in_next_profile_opened = false;
 
+std::vector<GURL>& FirstRunTabsInNextProfileOpened() {
+  static base::NoDestructor<std::vector<GURL>> first_run_tabs;
+  return *first_run_tabs;
+}
+
 ProfilePicker::AvailabilityOnStartup GetAvailabilityOnStartup() {
   int availability_on_startup = g_browser_process->local_state()->GetInteger(
       prefs::kBrowserProfilePickerAvailabilityOnStartup);
@@ -46,10 +54,14 @@ ProfilePicker::AvailabilityOnStartup GetAvailabilityOnStartup() {
   }
 }
 
+// Sumo: Google's sign-in first run never shows (its promotions are removed).
+// A function, not a literal, so the checks below stay reachable code.
+bool SumoGoogleFirstRunOff() {
+  return true;
+}
+
 bool IsFirstRunDisabledByPolicy(Profile& profile) {
-  const PrefService* const local_state = g_browser_process->local_state();
-  if (!local_state->GetBoolean(prefs::kPromotionsEnabled)) {
-    // Corresponding policy: PromotionsEnabled=false
+  if (SumoGoogleFirstRunOff()) {
     return true;
   }
 
@@ -262,3 +274,13 @@ void ProfilePicker::SetOpenCommandLineUrlsInNextProfileOpened(bool value) {
 bool ProfilePicker::GetOpenCommandLineUrlsInNextProfileOpened() {
   return g_open_command_line_urls_in_next_profile_opened;
 }
+
+// static
+void ProfilePicker::SetFirstRunTabsInNextProfileOpened(std::vector<GURL> urls) {
+  FirstRunTabsInNextProfileOpened() = std::move(urls);
+}
+
+// static
+std::vector<GURL> ProfilePicker::TakeFirstRunTabsInNextProfileOpened() {
+  return std::exchange(FirstRunTabsInNextProfileOpened(), std::vector<GURL>());
+}
