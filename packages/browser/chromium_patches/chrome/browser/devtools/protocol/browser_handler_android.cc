diff --git a/chrome/browser/devtools/protocol/browser_handler_android.cc b/chrome/browser/devtools/protocol/browser_handler_android.cc
index 634e9a2b119a83444c50f8070f10f875272229f0..d967afc506ea9900668f09a5ce4aced629d23fbe 100644
--- a/chrome/browser/devtools/protocol/browser_handler_android.cc
+++ b/chrome/browser/devtools/protocol/browser_handler_android.cc
@@ -17,6 +17,7 @@
 #include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
 #include "components/sessions/core/session_id.h"
+#include "content/public/browser/devtools_agent_host.h"
 #include "ui/base/base_window.h"
 #include "ui/gfx/geometry/rect.h"
 
@@ -245,6 +246,70 @@ Response BrowserHandlerAndroid::GetWindowForTarget(
   return BuildBoundsForWindowId(window_id.value(), out_bounds);
 }
 
+Response BrowserHandlerAndroid::GetTabForTarget(
+    std::optional<std::string> target_id,
+    int* out_tab_id,
+    int* out_window_id) {
+  auto host =
+      content::DevToolsAgentHost::GetForId(target_id.value_or(target_id_));
+  if (!host)
+    return Response::ServerError("No matching target");
+  content::WebContents* web_contents = host->GetWebContents();
+  if (!web_contents)
+    return Response::ServerError("No web contents in the target");
+
+  TabAndroid* found = nullptr;
+  TabModelList::ForEachAll([web_contents, &found](TabModel* model) {
+    for (int i = 0; i < model->GetTabCount(); ++i) {
+      TabAndroid* tab = model->GetTabAt(i);
+      if (tab && tab->web_contents() == web_contents) {
+        found = tab;
+        return false;
+      }
+    }
+    return true;
+  });
+  if (found) {
+    *out_tab_id = found->GetAndroidId();
+    *out_window_id = found->GetWindowId().id();
+    return Response::Success();
+  }
+
+  return Response::ServerError("Tab not found");
+}
+
+Response BrowserHandlerAndroid::GetTargetForTab(
+    int tab_id,
+    std::string* out_target_id,
+    int* out_window_id) {
+  TabAndroid* tab = nullptr;
+  TabModelList::ForEachAll([tab_id, &tab](TabModel* model) {
+    for (int i = 0; i < model->GetTabCount(); ++i) {
+      TabAndroid* candidate = model->GetTabAt(i);
+      if (candidate && candidate->GetAndroidId() == tab_id) {
+        tab = candidate;
+        return false;
+      }
+    }
+    return true;
+  });
+  if (!tab)
+    return Response::ServerError("No tab with given id");
+
+  content::WebContents* web_contents = tab->web_contents();
+  if (!web_contents)
+    return Response::ServerError("Tab has no web contents");
+
+  scoped_refptr<content::DevToolsAgentHost> host =
+      content::DevToolsAgentHost::GetOrCreateFor(web_contents);
+  if (!host)
+    return Response::ServerError("No target for tab");
+
+  *out_target_id = host->GetId();
+  *out_window_id = tab->GetWindowId().id();
+  return Response::Success();
+}
+
 Response BrowserHandlerAndroid::GetWindowBounds(
     int window_id,
     std::unique_ptr<protocol::Browser::Bounds>* out_bounds) {
@@ -369,3 +434,199 @@ protocol::Response BrowserHandlerAndroid::ExecuteBrowserCommand(
     const protocol::Browser::BrowserCommandId& command_id) {
   return Response::MethodNotFound(kNotImplemented);
 }
+
+// --- Window Management (all stubs) ---
+
+Response BrowserHandlerAndroid::GetProfiles(
+    std::unique_ptr<protocol::Array<protocol::Browser::BrowserProfileInfo>>*
+        out_profiles) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+void BrowserHandlerAndroid::LoadProfile(
+    const std::string& browser_profile_id,
+    std::unique_ptr<LoadProfileCallback> callback) {
+  callback->sendFailure(Response::MethodNotFound(kNotImplemented));
+}
+
+Response BrowserHandlerAndroid::GetWindows(
+    std::unique_ptr<protocol::Array<protocol::Browser::WindowInfo>>*
+        out_windows) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::GetActiveWindow(
+    std::unique_ptr<protocol::Browser::WindowInfo>* out_window) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::CreateWindow(
+    std::optional<std::string> url,
+    std::unique_ptr<protocol::Browser::Bounds> bounds,
+    std::optional<std::string> window_type,
+    std::optional<bool> hidden,
+    std::optional<std::string> browser_context_id,
+    std::unique_ptr<protocol::Browser::WindowInfo>* out_window) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::CloseWindow(int window_id) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::ActivateWindow(int window_id) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::SetWindowVisibility(
+    int window_id,
+    bool visible,
+    std::optional<bool> activate,
+    std::unique_ptr<protocol::Browser::WindowInfo>* out_window,
+    bool* out_replaced,
+    int* out_previous_window_id) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+// --- Tab Management ---
+
+Response BrowserHandlerAndroid::GetTabs(
+    std::optional<int> window_id,
+    std::optional<bool> include_hidden,
+    std::unique_ptr<protocol::Array<protocol::Browser::TabInfo>>* out_tabs) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::GetActiveTab(
+    std::optional<int> window_id,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::GetTabInfo(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::CreateTab(
+    std::optional<std::string> url,
+    std::optional<int> window_id,
+    std::optional<int> index,
+    std::optional<bool> background,
+    std::optional<bool> pinned,
+    std::optional<std::string> browser_context_id,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::CloseTab(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::ActivateTab(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::MoveTab(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id,
+    std::optional<int> window_id,
+    std::optional<int> index,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::DuplicateTab(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::PinTab(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::UnpinTab(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::ShowTab(
+    std::optional<std::string> target_id,
+    std::optional<int> tab_id,
+    std::optional<int> window_id,
+    std::optional<int> index,
+    std::optional<bool> activate,
+    std::unique_ptr<protocol::Browser::TabInfo>* out_tab) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+// --- Tab Group Management (all stubs) ---
+
+Response BrowserHandlerAndroid::GetTabGroups(
+    std::optional<int> window_id,
+    std::unique_ptr<protocol::Array<protocol::Browser::TabGroupInfo>>*
+        out_groups) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::CreateTabGroup(
+    std::unique_ptr<protocol::Array<int>> tab_ids,
+    std::optional<std::string> title,
+    std::unique_ptr<protocol::Browser::TabGroupInfo>* out_group) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::UpdateTabGroup(
+    const std::string& group_id,
+    std::optional<std::string> title,
+    std::optional<std::string> color,
+    std::optional<bool> collapsed,
+    std::unique_ptr<protocol::Browser::TabGroupInfo>* out_group) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::CloseTabGroup(const std::string& group_id) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::AddTabsToGroup(
+    const std::string& group_id,
+    std::unique_ptr<protocol::Array<int>> tab_ids,
+    std::unique_ptr<protocol::Browser::TabGroupInfo>* out_group) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::RemoveTabsFromGroup(
+    std::unique_ptr<protocol::Array<int>> tab_ids) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+Response BrowserHandlerAndroid::MoveTabGroup(
+    const std::string& group_id,
+    std::optional<int> window_id,
+    std::optional<int> index,
+    std::unique_ptr<protocol::Browser::TabGroupInfo>* out_group) {
+  return Response::MethodNotFound(kNotImplemented);
+}
+
+// Sumo: the desktop asks before closing a tab an assistant run
+// is attached to; Android has no such question, so the list is accepted and
+// does nothing.
+Response BrowserHandlerAndroid::SetAgentRunTabs(
+    std::unique_ptr<protocol::Array<int>> tab_ids) {
+  return Response::Success();
+}
+
