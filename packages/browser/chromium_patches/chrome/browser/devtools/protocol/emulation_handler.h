diff --git a/chrome/browser/devtools/protocol/emulation_handler.h b/chrome/browser/devtools/protocol/emulation_handler.h
index 462713add38801cbe2c9e14e67965d30d842e28b..7bd1c2e89e55d262b8a099b4a120f2860eba33ff 100644
--- a/chrome/browser/devtools/protocol/emulation_handler.h
+++ b/chrome/browser/devtools/protocol/emulation_handler.h
@@ -27,6 +27,7 @@ class EmulationHandler : public protocol::Emulation::Backend {
   // Emulation::Backend:
   protocol::Response Disable() override;
   protocol::Response SetAutomationOverride(bool enabled) override;
+  protocol::Response SetFocusEmulationEnabled(bool enabled) override;
   protocol::Response GetScreenInfos(
       std::unique_ptr<protocol::Array<protocol::Emulation::ScreenInfo>>*
           out_screen_infos) override;
@@ -66,6 +67,7 @@ class EmulationHandler : public protocol::Emulation::Backend {
 
   raw_ptr<content::DevToolsAgentHost> agent_host_;
   base::WeakPtr<infobars::InfoBar> automation_info_bar_;
+  bool focus_emulation_enabled_ = false;
 };
 
 #endif  // CHROME_BROWSER_DEVTOOLS_PROTOCOL_EMULATION_HANDLER_H_
