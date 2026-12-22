diff --git a/content/browser/devtools/devtools_http_handler.h b/content/browser/devtools/devtools_http_handler.h
index 107e08a782efa89707fedf315ac07ed2a22a88b3..a1a6ae60745851ef0b87f82b42f233b9684ef4de 100644
--- a/content/browser/devtools/devtools_http_handler.h
+++ b/content/browser/devtools/devtools_http_handler.h
@@ -56,7 +56,9 @@ class DevToolsHttpHandler {
       const base::FilePath& active_port_output_directory,
       const base::FilePath& debug_frontend_dir,
       DevToolsAgentHost::RemoteDebuggingServerMode mode =
-          DevToolsAgentHost::RemoteDebuggingServerMode::kDefault);
+          DevToolsAgentHost::RemoteDebuggingServerMode::kDefault,
+      // Sumo: for kSumoPrivate, the one browser path the server answers.
+      const std::string& sumo_private_browser_path = std::string());
 
   DevToolsHttpHandler(const DevToolsHttpHandler&) = delete;
   DevToolsHttpHandler& operator=(const DevToolsHttpHandler&) = delete;
