diff --git a/chrome/browser/web_applications/os_integration/mac/apps_folder_support.mm b/chrome/browser/web_applications/os_integration/mac/apps_folder_support.mm
index 3f165d664f374f3f4ee33e425a7bd1018b537ed9..e49e7ad950cb6a89944bddab0454a79d3c137e88 100644
--- a/chrome/browser/web_applications/os_integration/mac/apps_folder_support.mm
+++ b/chrome/browser/web_applications/os_integration/mac/apps_folder_support.mm
@@ -38,7 +38,7 @@ namespace {
 std::atomic<bool> g_have_localized_app_dir_name{false};
 
 base::FilePath GetLocalizableAppShortcutsSubdirName() {
-  static const char kChromiumAppDirName[] = "Chromium Apps.localized";
+  static const char kChromiumAppDirName[] = "Sumo Apps.localized";
   static const char kChromeAppDirName[] = "Chrome Apps.localized";
   static const char kChromeCanaryAppDirName[] = "Chrome Canary Apps.localized";
 
