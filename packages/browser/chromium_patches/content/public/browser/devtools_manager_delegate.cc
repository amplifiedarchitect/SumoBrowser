diff --git a/content/public/browser/devtools_manager_delegate.cc b/content/public/browser/devtools_manager_delegate.cc
index 66a03911bb1bf48866d966f1e09bce09fe59610e..f1a10e2790d78105acf3b45440ab7a1b6835dca3 100644
--- a/content/public/browser/devtools_manager_delegate.cc
+++ b/content/public/browser/devtools_manager_delegate.cc
@@ -66,6 +66,12 @@ std::optional<bool> DevToolsManagerDelegate::ShouldReportAsTabTarget(
   return std::nullopt;
 }
 
+bool DevToolsManagerDelegate::GetTargetTabId(WebContents* web_contents,
+                                              int* tab_id,
+                                              int* window_id) {
+  return false;
+}
+
 DevToolsAgentHost::List DevToolsManagerDelegate::RemoteDebuggingTargets(
     DevToolsManagerDelegate::TargetType target_type) {
   return DevToolsAgentHost::GetOrCreateAll();
