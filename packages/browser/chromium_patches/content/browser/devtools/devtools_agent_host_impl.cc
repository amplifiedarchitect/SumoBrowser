diff --git a/content/browser/devtools/devtools_agent_host_impl.cc b/content/browser/devtools/devtools_agent_host_impl.cc
index 444b49c0a20b05f8160971ef885d9d7d3f28bf24..7cd6f2bb3872413891d8973cbd0e64685e5e854e 100644
--- a/content/browser/devtools/devtools_agent_host_impl.cc
+++ b/content/browser/devtools/devtools_agent_host_impl.cc
@@ -217,6 +217,19 @@ void DevToolsAgentHost::StartRemoteDebuggingServer(
       debug_frontend_dir, mode));
 }
 
+// static
+void DevToolsAgentHost::StartSumoPrivateDebuggingServer(
+    std::unique_ptr<DevToolsSocketFactory> server_socket_factory,
+    const std::string& browser_path) {
+  DevToolsManagerDelegate* delegate =
+      DevToolsManager::GetInstance()->delegate();
+  CHECK(delegate);
+  SetDevToolsHttpHandler(std::make_unique<DevToolsHttpHandler>(
+      delegate, std::move(server_socket_factory), base::FilePath(),
+      base::FilePath(), RemoteDebuggingServerMode::kSumoPrivate,
+      browser_path));
+}
+
 // static
 void DevToolsAgentHost::StartRemoteDebuggingPipeHandler(
     base::OnceClosure on_disconnect) {
