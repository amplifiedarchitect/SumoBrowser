diff --git a/chrome/browser/extensions/api/side_panel/side_panel_api.cc b/chrome/browser/extensions/api/side_panel/side_panel_api.cc
index 99e9cc39ad41e6cd7e85d8dc5340500628f7df86..9321a62612c2488b9396b56d8f66cadfce4ab81c 100644
--- a/chrome/browser/extensions/api/side_panel/side_panel_api.cc
+++ b/chrome/browser/extensions/api/side_panel/side_panel_api.cc
@@ -73,11 +73,11 @@ ExtensionFunction::ResponseAction SidePanelOpenFunction::RunFunction() {
   EXTENSION_FUNCTION_VALIDATE(extension());
 
   // `sidePanel.open()` requires a user gesture.
-  if (!user_gesture()) {
-    return RespondNow(
-        Error("`sidePanel.open()` may only be called in "
-              "response to a user gesture."));
-  }
+  // if (!user_gesture()) {
+  //   return RespondNow(
+  //       Error("`sidePanel.open()` may only be called in "
+  //             "response to a user gesture."));
+  // }
 
   std::optional<api::side_panel::Open::Params> params =
       api::side_panel::Open::Params::Create(args());
@@ -168,4 +168,54 @@ ExtensionFunction::ResponseAction SidePanelCloseFunction::RunFunction() {
   return RespondNow(NoArguments());
 }
 
+ExtensionFunction::ResponseAction
+SidePanelSumoToggleFunction::RunFunction() {
+  EXTENSION_FUNCTION_VALIDATE(extension());
+
+  std::optional<api::side_panel::SumoToggle::Params> params =
+      api::side_panel::SumoToggle::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  // Convert optional open parameter.
+  std::optional<bool> desired_state = std::nullopt;
+  if (params->options.open.has_value()) {
+    desired_state = params->options.open.value();
+  }
+
+  SidePanelService* service = GetService();
+  base::expected<bool, std::string> toggle_result =
+      service->SumoToggleSidePanelForTab(
+          *extension(), browser_context(), params->options.tab_id,
+          include_incognito_information(), desired_state);
+
+  if (!toggle_result.has_value()) {
+    return RespondNow(Error(std::move(toggle_result.error())));
+  }
+
+  api::side_panel::SumoToggleResult result;
+  result.opened = toggle_result.value();
+  return RespondNow(WithArguments(result.ToValue()));
+}
+
+ExtensionFunction::ResponseAction
+SidePanelSumoIsOpenFunction::RunFunction() {
+  EXTENSION_FUNCTION_VALIDATE(extension());
+
+  std::optional<api::side_panel::SumoIsOpen::Params> params =
+      api::side_panel::SumoIsOpen::Params::Create(args());
+  EXTENSION_FUNCTION_VALIDATE(params);
+
+  SidePanelService* service = GetService();
+  base::expected<bool, std::string> is_open_result =
+      service->SumoIsSidePanelOpenForTab(
+          *extension(), browser_context(), params->options.tab_id,
+          include_incognito_information());
+
+  if (!is_open_result.has_value()) {
+    return RespondNow(Error(std::move(is_open_result.error())));
+  }
+
+  return RespondNow(WithArguments(is_open_result.value()));
+}
+
 }  // namespace extensions
