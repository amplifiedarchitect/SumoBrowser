diff --git a/chrome/browser/ui/webui/settings/about_handler.h b/chrome/browser/ui/webui/settings/about_handler.h
index d9b2085047ed09ed8f717f093919b1f472808e1f..3069d2e2bf420205d2645ac5f64ff181192a747d 100644
--- a/chrome/browser/ui/webui/settings/about_handler.h
+++ b/chrome/browser/ui/webui/settings/about_handler.h
@@ -66,6 +66,12 @@ class AboutHandler : public settings::SettingsPageUIHandler,
   // update status. On other platforms, it will request and perform an update
   // (if one is available).
   void HandleRefreshUpdateStatus(const base::ListValue& args);
+
+#if BUILDFLAG(IS_WIN)
+  // "Update now" and "Try again" (sumo_update::BrowserUpdater).
+  void HandleSumoInstallUpdate(const base::ListValue& args);
+#endif
+
   void RefreshUpdateStatus();
 
 #if BUILDFLAG(IS_MAC)
