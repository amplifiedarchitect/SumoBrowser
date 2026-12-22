diff --git a/chrome/browser/ui/webui/help/version_updater_basic.cc b/chrome/browser/ui/webui/help/version_updater_basic.cc
index ebcef5637b150bae26ed47e46fafd6b8fa39f128..69c8b59b920835a925f210f13450383f41d01d20 100644
--- a/chrome/browser/ui/webui/help/version_updater_basic.cc
+++ b/chrome/browser/ui/webui/help/version_updater_basic.cc
@@ -5,9 +5,16 @@
 #include <memory>
 #include <string>
 
+#include "base/logging.h"
+#include "chrome/browser/buildflags.h"
 #include "chrome/browser/ui/webui/help/version_updater.h"
 #include "chrome/browser/upgrade_detector/upgrade_detector.h"
 
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+#include "chrome/browser/sumo_update/browser_updater.h"
+#include "chrome/browser/ui/webui/help/sumo_version_updater_win.h"
+#endif
+
 namespace {
 
 // Bare bones implementation just checks if a new version is ready.
@@ -31,5 +38,10 @@ class VersionUpdaterBasic : public VersionUpdater {
 
 std::unique_ptr<VersionUpdater> VersionUpdater::Create(
     content::WebContents* web_contents) {
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+  if (sumo_update::BrowserUpdater::GetInstance().enabled()) {
+    return std::make_unique<SumoVersionUpdater>();
+  }
+#endif
   return std::make_unique<VersionUpdaterBasic>();
 }
