diff --git a/chrome/browser/download/chrome_download_manager_delegate.cc b/chrome/browser/download/chrome_download_manager_delegate.cc
index d13bb1f08edd551c181891390c736d3336f9fe58..6ecd04f561f1dd81b0a2e73e8434ce21bc7e6d11 100644
--- a/chrome/browser/download/chrome_download_manager_delegate.cc
+++ b/chrome/browser/download/chrome_download_manager_delegate.cc
@@ -52,6 +52,8 @@
 #include "chrome/browser/platform_util.h"
 #include "chrome/browser/policy/chrome_policy_blocklist_service_factory.h"
 #include "chrome/browser/profiles/profile.h"
+#include "chrome/browser/sumo_downloads/sumo_release_asset.h"
+#include "chrome/browser/sumo_downloads/sumo_release_download.h"
 #include "chrome/browser/tab_group_sync/tab_group_sync_tab_state.h"
 #include "chrome/browser/ui/chrome_pages.h"
 #include "chrome/browser/ui/scoped_tabbed_browser_displayer.h"
@@ -1073,34 +1075,20 @@ bool ChromeDownloadManagerDelegate::IsDownloadReadyForCompletion(
       }
     }
 
+    // Sumo: without Safe Browsing, a file from one of our own release links is
+    // safe when its SHA-256 matches the one the release publishes.
+    if (item->GetDangerType() ==
+            download::DOWNLOAD_DANGER_TYPE_MAYBE_DANGEROUS_CONTENT &&
+        sumo_downloads::StartReleaseDownloadCheck(
+            item,
+            base::BindOnce(&ChromeDownloadManagerDelegate::SumoReleaseCheckDone,
+                           weak_ptr_factory_.GetWeakPtr(), item->GetId()))) {
+      return false;
+    }
+
     // In case the service was disabled between the download starting and now,
     // we need to restore the danger state.
-    download::DownloadDangerType danger_type = item->GetDangerType();
-    if (DownloadItemModel(item).GetDangerLevel() !=
-            DownloadFileType::NOT_DANGEROUS &&
-        (danger_type == download::DOWNLOAD_DANGER_TYPE_NOT_DANGEROUS ||
-         danger_type ==
-             download::DOWNLOAD_DANGER_TYPE_MAYBE_DANGEROUS_CONTENT)) {
-      DVLOG(2) << __func__
-               << "() SB service disabled. Marking download as DANGEROUS FILE";
-      if (ShouldBlockFile(item,
-                          download::DOWNLOAD_DANGER_TYPE_DANGEROUS_FILE)) {
-        MaybeReportDangerousDownloadBlocked(
-            download_prefs_->download_restriction(), "DANGEROUS_FILE_TYPE",
-            item->GetTargetFilePath().AsUTF8Unsafe(), item);
-
-        item->OnContentCheckCompleted(
-            // Specifying a dangerous type here would take precedence over the
-            // blocking of the file.
-            download::DOWNLOAD_DANGER_TYPE_NOT_DANGEROUS,
-            IsForceSaveToCloud(danger_type)
-                ? download::DOWNLOAD_INTERRUPT_REASON_LOCAL_DOWNLOAD_BLOCKED
-                : download::DOWNLOAD_INTERRUPT_REASON_FILE_BLOCKED);
-      } else {
-        item->OnContentCheckCompleted(
-            download::DOWNLOAD_DANGER_TYPE_DANGEROUS_FILE,
-            download::DOWNLOAD_INTERRUPT_REASON_NONE);
-      }
+    if (MarkDangerousWithoutSafeBrowsing(item)) {
       state->CompleteDownload();
       return false;
     }
@@ -2037,6 +2025,13 @@ void ChromeDownloadManagerDelegate::CheckDownloadUrl(
       return;
     }
   }
+  // Sumo: a download from one of our own release links is checked against the
+  // release's published SHA-256 when it finishes (IsDownloadReadyForCompletion).
+  if (sumo_downloads::ReleaseAssetForUrlChain(download->GetUrlChain())) {
+    std::move(callback).Run(
+        download::DOWNLOAD_DANGER_TYPE_MAYBE_DANGEROUS_CONTENT);
+    return;
+  }
 #endif
   std::move(callback).Run(download::DOWNLOAD_DANGER_TYPE_NOT_DANGEROUS);
 }
@@ -2051,6 +2046,56 @@ void ChromeDownloadManagerDelegate::GetFileMimeType(
 }
 
 #if BUILDFLAG(SAFE_BROWSING_DOWNLOAD_PROTECTION)
+bool ChromeDownloadManagerDelegate::MarkDangerousWithoutSafeBrowsing(
+    DownloadItem* item) {
+  download::DownloadDangerType danger_type = item->GetDangerType();
+  if (DownloadItemModel(item).GetDangerLevel() ==
+          DownloadFileType::NOT_DANGEROUS ||
+      (danger_type != download::DOWNLOAD_DANGER_TYPE_NOT_DANGEROUS &&
+       danger_type != download::DOWNLOAD_DANGER_TYPE_MAYBE_DANGEROUS_CONTENT)) {
+    return false;
+  }
+  DVLOG(2) << __func__
+           << "() SB service disabled. Marking download as DANGEROUS FILE";
+  if (ShouldBlockFile(item, download::DOWNLOAD_DANGER_TYPE_DANGEROUS_FILE)) {
+    MaybeReportDangerousDownloadBlocked(
+        download_prefs_->download_restriction(), "DANGEROUS_FILE_TYPE",
+        item->GetTargetFilePath().AsUTF8Unsafe(), item);
+
+    item->OnContentCheckCompleted(
+        // Specifying a dangerous type here would take precedence over the
+        // blocking of the file.
+        download::DOWNLOAD_DANGER_TYPE_NOT_DANGEROUS,
+        IsForceSaveToCloud(danger_type)
+            ? download::DOWNLOAD_INTERRUPT_REASON_LOCAL_DOWNLOAD_BLOCKED
+            : download::DOWNLOAD_INTERRUPT_REASON_FILE_BLOCKED);
+  } else {
+    item->OnContentCheckCompleted(download::DOWNLOAD_DANGER_TYPE_DANGEROUS_FILE,
+                                  download::DOWNLOAD_INTERRUPT_REASON_NONE);
+  }
+  return true;
+}
+
+void ChromeDownloadManagerDelegate::SumoReleaseCheckDone(uint32_t download_id,
+                                                         bool verified) {
+  DownloadItem* item =
+      download_manager_ ? download_manager_->GetDownload(download_id) : nullptr;
+  if (!item || item->GetState() != DownloadItem::IN_PROGRESS) {
+    return;
+  }
+  SafeBrowsingState* state = static_cast<SafeBrowsingState*>(
+      item->GetUserData(&SafeBrowsingState::kSafeBrowsingUserDataKey));
+  if (!state || state->is_complete()) {
+    return;
+  }
+  // Not verified: the same check as any download Safe Browsing can't scan.
+  if (verified || !MarkDangerousWithoutSafeBrowsing(item)) {
+    item->OnContentCheckCompleted(download::DOWNLOAD_DANGER_TYPE_NOT_DANGEROUS,
+                                  download::DOWNLOAD_INTERRUPT_REASON_NONE);
+  }
+  state->CompleteDownload();
+}
+
 void ChromeDownloadManagerDelegate::CheckClientDownloadDone(
     uint32_t download_id,
     safe_browsing::DownloadCheckResult result) {
