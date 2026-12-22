diff --git a/chrome/browser/ui/views/profiles/profile_management_flow_controller.cc b/chrome/browser/ui/views/profiles/profile_management_flow_controller.cc
index 69017a1e30975a7ae7a4d79ae50ac6959981caba..b310290caa176b8c6efda8e1c42e56fe449e4b71 100644
--- a/chrome/browser/ui/views/profiles/profile_management_flow_controller.cc
+++ b/chrome/browser/ui/views/profiles/profile_management_flow_controller.cc
@@ -6,6 +6,9 @@
 
 #include <iterator>
 
+#include <utility>
+#include <vector>
+
 #include "base/check_is_test.h"
 #include "base/files/file_path.h"
 #include "base/functional/bind.h"
@@ -228,16 +231,18 @@ void ProfileManagementFlowController::FinishFlowAndRunInBrowser(
   bool open_command_line_urls =
       ProfilePicker::GetOpenCommandLineUrlsInNextProfileOpened();
   ProfilePicker::SetOpenCommandLineUrlsInNextProfileOpened(false);
+  std::vector<GURL> first_run_tabs =
+      ProfilePicker::TakeFirstRunTabsInNextProfileOpened();
 
   // Start by opening the browser window, to ensure that we have another
   // KeepAlive for `profile` by the time we clear the flow and its host.
   // TODO(crbug.com/40242414): Make sure we do something or log an error if
   // opening a browser window was not possible.
-  profiles::OpenBrowserWindowForProfile(
+  profiles::OpenBrowserWindowForProfileWithFirstRunTabs(
       std::move(post_browser_open_callback),
       /*always_create=*/false,   // Don't create a window if one already exists.
       /*is_new_profile=*/false,  // Don't create a first run window.
-      open_command_line_urls, profile);
+      open_command_line_urls, profile, std::move(first_run_tabs));
 }
 
 base::OnceClosure
