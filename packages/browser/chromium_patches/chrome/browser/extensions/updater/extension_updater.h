diff --git a/chrome/browser/extensions/updater/extension_updater.h b/chrome/browser/extensions/updater/extension_updater.h
index a0fd29707603edc2405e286c8cf3b338d970cc33..c516131f5392ba92749fd1cb243ae349e302d38a 100644
--- a/chrome/browser/extensions/updater/extension_updater.h
+++ b/chrome/browser/extensions/updater/extension_updater.h
@@ -156,6 +156,13 @@ class ExtensionUpdater : public KeyedService,
   // regularly scheduled check or a pending check from CheckSoon().
   void CheckNow(CheckParams params);
 
+  // Immediately installs pending extensions with the given IDs.
+  // Unlike CheckNow() with specific IDs (which checks installed extensions),
+  // this method specifically targets extensions in the PendingExtensionManager.
+  // Use this when you need to force-install extensions that have been registered
+  // as pending but haven't been downloaded yet.
+  void InstallPendingNow(CheckParams params);
+
   // Returns true iff CheckSoon() has been called but the update check
   // hasn't been performed yet.  This is used mostly by tests; calling
   // code should just call CheckSoon().
