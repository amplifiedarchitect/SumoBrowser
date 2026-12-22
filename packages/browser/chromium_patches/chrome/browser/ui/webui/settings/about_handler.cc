diff --git a/chrome/browser/ui/webui/settings/about_handler.cc b/chrome/browser/ui/webui/settings/about_handler.cc
index 2f0eca6dc98a1906d8593b20bc4fb7c47d9e81e8..e15252e67170dcf9d7f0930df38a08a13a293333 100644
--- a/chrome/browser/ui/webui/settings/about_handler.cc
+++ b/chrome/browser/ui/webui/settings/about_handler.cc
@@ -25,6 +25,7 @@
 #include "base/time/default_clock.h"
 #include "build/build_config.h"
 #include "chrome/browser/browser_process.h"
+#include "chrome/browser/buildflags.h"
 #include "chrome/browser/chrome_content_browser_client.h"
 #include "chrome/browser/enterprise/browser_management/management_service_factory.h"
 #include "chrome/browser/profiles/profile.h"
@@ -50,6 +51,10 @@
 #include "ui/base/l10n/l10n_util.h"
 #include "v8/include/v8-version-string.h"
 
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+#include "chrome/browser/sumo_update/browser_updater.h"
+#endif
+
 #if BUILDFLAG(IS_CHROMEOS)
 #include <optional>
 
@@ -307,6 +312,12 @@ void AboutHandler::RegisterMessages() {
       "refreshUpdateStatus",
       base::BindRepeating(&AboutHandler::HandleRefreshUpdateStatus,
                           base::Unretained(this)));
+#if BUILDFLAG(IS_WIN)
+  web_ui()->RegisterMessageCallback(
+      "sumoInstallUpdate",
+      base::BindRepeating(&AboutHandler::HandleSumoInstallUpdate,
+                          base::Unretained(this)));
+#endif
   web_ui()->RegisterMessageCallback(
       "openFeedbackDialog",
       base::BindRepeating(&AboutHandler::HandleOpenFeedbackDialog,
@@ -488,6 +499,20 @@ void AboutHandler::HandlePageReady(const base::ListValue& args) {
   AllowJavascript();
 }
 
+#if BUILDFLAG(IS_WIN)
+void AboutHandler::HandleSumoInstallUpdate(const base::ListValue& args) {
+#if BUILDFLAG(ENABLE_SUMO_UPDATER)
+  sumo_update::BrowserUpdater& updater =
+      sumo_update::BrowserUpdater::GetInstance();
+  if (updater.error() == sumo_update::BrowserUpdater::Error::kCheck) {
+    updater.Check();
+  } else {
+    updater.DownloadAndInstall();
+  }
+#endif
+}
+#endif
+
 void AboutHandler::HandleRefreshUpdateStatus(const base::ListValue& args) {
   AllowJavascript();
   RefreshUpdateStatus();
