diff --git a/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler.cc b/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler.cc
index b4261c69afe569fe3f3107f0d8483ce1b3b48273..07a5de92f07ca1f4d3696220d8660f257d0314a9 100644
--- a/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler.cc
+++ b/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler.cc
@@ -143,6 +143,9 @@ MojoActionForChromeAction(actions::ActionId action_id) {
           kShowTabsFromOtherDevices;
     case kActionGlicSmartSelectionToolbar:
       return side_panel::customize_chrome::mojom::ActionId::kGlicSmartSelection;
+    // Sumo: custom toolbar actions
+    case kActionSidePanelShowThirdPartyLlm:
+      return side_panel::customize_chrome::mojom::ActionId::kShowThirdPartyLlm;
     default:
       return std::nullopt;
   }
@@ -210,6 +213,9 @@ std::optional<actions::ActionId> ChromeActionForMojoAction(
       return kActionTtcToolbar;
     case side_panel::customize_chrome::mojom::ActionId::kGlicSmartSelection:
       return kActionGlicSmartSelectionToolbar;
+    // Sumo: custom toolbar actions
+    case side_panel::customize_chrome::mojom::ActionId::kShowThirdPartyLlm:
+      return kActionSidePanelShowThirdPartyLlm;
     default:
       return std::nullopt;
   }
@@ -387,6 +393,8 @@ void CustomizeToolbarHandler::ListActions(ListActionsCallback callback) {
              side_panel::customize_chrome::mojom::CategoryId::kYourChrome);
   add_action(kActionSidePanelShowTabsFromOtherDevices,
              side_panel::customize_chrome::mojom::CategoryId::kYourChrome);
+  add_action(kActionSidePanelShowThirdPartyLlm,
+             side_panel::customize_chrome::mojom::CategoryId::kYourChrome);
   add_action(kActionSidePanelShowHistoryCluster,
              side_panel::customize_chrome::mojom::CategoryId::kYourChrome);
   add_action(kActionShowDownloads,
