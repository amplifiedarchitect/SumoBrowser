diff --git a/chrome/browser/download/chrome_download_manager_delegate.h b/chrome/browser/download/chrome_download_manager_delegate.h
index 09cb1bf9e43f958e12e489e1ff773e31b9e2ef2c..cb27cdb2d1302b50df4d0723d8a203151d93e3c5 100644
--- a/chrome/browser/download/chrome_download_manager_delegate.h
+++ b/chrome/browser/download/chrome_download_manager_delegate.h
@@ -216,6 +216,13 @@ class ChromeDownloadManagerDelegate
   void CheckClientDownloadDone(uint32_t download_id,
                                safe_browsing::DownloadCheckResult result);
 
+  // Without Safe Browsing: marks a file of a dangerous type DANGEROUS_FILE (or
+  // blocks it by policy). False when there is nothing to mark.
+  bool MarkDangerousWithoutSafeBrowsing(download::DownloadItem* item);
+
+  // Sumo: the release-file check (sumo_downloads) is done.
+  void SumoReleaseCheckDone(uint32_t download_id, bool verified);
+
   // Callback function after scanning completes for a save package.
   void CheckSavePackageScanningDone(uint32_t download_id,
                                     safe_browsing::DownloadCheckResult result);
