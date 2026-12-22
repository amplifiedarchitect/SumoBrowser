diff --git a/chrome/browser/extensions/api/side_panel/side_panel_api.h b/chrome/browser/extensions/api/side_panel/side_panel_api.h
index 72a88888eb9fc5acdda1c6b683effd0c2db4cdff..774b94a64b99f4a4ed93156573b6c277df796d2b 100644
--- a/chrome/browser/extensions/api/side_panel/side_panel_api.h
+++ b/chrome/browser/extensions/api/side_panel/side_panel_api.h
@@ -115,6 +115,36 @@ class SidePanelCloseFunction : public SidePanelApiFunction {
   ResponseAction RunFunction() override;
 };
 
+class SidePanelSumoToggleFunction : public SidePanelApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sidePanel.sumoToggle",
+                             SIDEPANEL_SUMOTOGGLE)
+  SidePanelSumoToggleFunction() = default;
+  SidePanelSumoToggleFunction(const SidePanelSumoToggleFunction&) =
+      delete;
+  SidePanelSumoToggleFunction& operator=(
+      const SidePanelSumoToggleFunction&) = delete;
+
+ private:
+  ~SidePanelSumoToggleFunction() override = default;
+  ResponseAction RunFunction() override;
+};
+
+class SidePanelSumoIsOpenFunction : public SidePanelApiFunction {
+ public:
+  DECLARE_EXTENSION_FUNCTION("sidePanel.sumoIsOpen",
+                             SIDEPANEL_SUMOISOPEN)
+  SidePanelSumoIsOpenFunction() = default;
+  SidePanelSumoIsOpenFunction(const SidePanelSumoIsOpenFunction&) =
+      delete;
+  SidePanelSumoIsOpenFunction& operator=(
+      const SidePanelSumoIsOpenFunction&) = delete;
+
+ private:
+  ~SidePanelSumoIsOpenFunction() override = default;
+  ResponseAction RunFunction() override;
+};
+
 }  // namespace extensions
 
 #endif  // CHROME_BROWSER_EXTENSIONS_API_SIDE_PANEL_SIDE_PANEL_API_H_
