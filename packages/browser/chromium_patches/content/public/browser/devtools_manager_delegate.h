diff --git a/content/public/browser/devtools_manager_delegate.h b/content/public/browser/devtools_manager_delegate.h
index efa1830a0439d7098a1e9596fc078a532690a6a2..ba29c79ce3c020d87f662b3edd3baf5d3d4fcb78 100644
--- a/content/public/browser/devtools_manager_delegate.h
+++ b/content/public/browser/devtools_manager_delegate.h
@@ -109,6 +109,14 @@ class CONTENT_EXPORT DevToolsManagerDelegate {
   virtual std::optional<bool> ShouldReportAsTabTarget(
       WebContents* web_contents);
 
+  // Returns session-scoped tab and window identifiers for the given
+  // |web_contents|. Embedders that support tab identity (e.g. Chrome)
+  // should override this to populate tabId/windowId in TargetInfo.
+  // Returns false if the web contents does not have tab identity.
+  virtual bool GetTargetTabId(WebContents* web_contents,
+                              int* tab_id,
+                              int* window_id);
+
   // Chrome Devtools Protocol Target type to use. Before MPArch frame targets
   // were used, which correspond to the primary outermost frame in the
   // WebContents. With prerender and other MPArch features, there could be
