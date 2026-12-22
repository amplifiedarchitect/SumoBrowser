diff --git a/content/public/browser/devtools_agent_host.h b/content/public/browser/devtools_agent_host.h
index 5f390595bb3e2e4b456d8487594b91aafea09060..0b1c38906340da64e8c4dfc550a7acaf82194b95 100644
--- a/content/public/browser/devtools_agent_host.h
+++ b/content/public/browser/devtools_agent_host.h
@@ -54,6 +54,8 @@ class CONTENT_EXPORT DevToolsAgentHost
     // Each debugging connection will be rejected until the user explicitly
     // approves it.
     kWithApprovalOnly,
+    // Sumo: see StartSumoPrivateDebuggingServer.
+    kSumoPrivate,
   };
 
   static const char kTypeTab[];
@@ -148,6 +150,14 @@ class CONTENT_EXPORT DevToolsAgentHost
       const base::FilePath& debug_frontend_dir,
       RemoteDebuggingServerMode mode = RemoteDebuggingServerMode::kDefault);
   static void StopRemoteDebuggingServer();
+  // Sumo: starts the remote debugging server in its private form, for Sumo's
+  // agent server alone (release-plan §1 "Ports and keys"). It answers only a
+  // WebSocket on `browser_path` ("/devtools/browser/<secret>"), for the
+  // browser target, and 404 for everything else: no /json, no page targets,
+  // no frontend. It prints nothing and writes no DevToolsActivePort file.
+  static void StartSumoPrivateDebuggingServer(
+      std::unique_ptr<DevToolsSocketFactory> server_socket_factory,
+      const std::string& browser_path);
   // Returns the address of the remote debugging server, if started.
   // Returns empty string if server is not started.
   static std::string GetRemoteDebuggingServerAddress();
