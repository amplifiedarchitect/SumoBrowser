diff --git a/content/browser/devtools/devtools_http_handler.cc b/content/browser/devtools/devtools_http_handler.cc
index 55b08d0ecda1f9bbba4b84344a309ea15f6a4c8d..81018721d975c36fb66422f9a6c77240c35465fc 100644
--- a/content/browser/devtools/devtools_http_handler.cc
+++ b/content/browser/devtools/devtools_http_handler.cc
@@ -152,7 +152,8 @@ class ServerWrapper : net::HttpServer::Delegate {
   ServerWrapper(base::WeakPtr<DevToolsHttpHandler> handler,
                 std::unique_ptr<net::ServerSocket> socket,
                 const base::FilePath& debug_frontend_dir,
-                bool bundles_resources);
+                bool bundles_resources,
+                bool sumo_private = false);
 
   int GetLocalAddress(net::IPEndPoint* address);
 
@@ -184,16 +185,20 @@ class ServerWrapper : net::HttpServer::Delegate {
   std::unique_ptr<net::HttpServer> server_;
   base::FilePath debug_frontend_dir_;
   bool bundles_resources_;
+  // Sumo: the private server answers no HTTP request (no /json, no pages).
+  bool sumo_private_;
 };
 
 ServerWrapper::ServerWrapper(base::WeakPtr<DevToolsHttpHandler> handler,
                              std::unique_ptr<net::ServerSocket> socket,
                              const base::FilePath& debug_frontend_dir,
-                             bool bundles_resources)
+                             bool bundles_resources,
+                             bool sumo_private)
     : handler_(handler),
       server_(new net::HttpServer(std::move(socket), this)),
       debug_frontend_dir_(debug_frontend_dir),
-      bundles_resources_(bundles_resources) {}
+      bundles_resources_(bundles_resources),
+      sumo_private_(sumo_private) {}
 
 int ServerWrapper::GetLocalAddress(net::IPEndPoint* address) {
   return server_->GetLocalAddress(address);
@@ -282,7 +287,8 @@ void StartServerOnHandlerThread(
     const base::FilePath& output_directory,
     const base::FilePath& debug_frontend_dir,
     const std::string& browser_guid,
-    bool bundles_resources) {
+    bool bundles_resources,
+    bool sumo_private) {
   CHECK(thread->task_runner()->BelongsToCurrentThread(),
         base::NotFatalUntil::M159);
   std::unique_ptr<ServerWrapper> server_wrapper;
@@ -290,16 +296,18 @@ void StartServerOnHandlerThread(
       socket_factory->CreateForHttpServer();
   std::unique_ptr<net::IPEndPoint> ip_address(new net::IPEndPoint);
   if (server_socket) {
-    server_wrapper =
-        std::make_unique<ServerWrapper>(handler, std::move(server_socket),
-                                        debug_frontend_dir, bundles_resources);
+    server_wrapper = std::make_unique<ServerWrapper>(
+        handler, std::move(server_socket), debug_frontend_dir,
+        bundles_resources, sumo_private);
     if (server_wrapper->GetLocalAddress(ip_address.get()) != net::OK)
       ip_address.reset();
   } else {
     ip_address.reset();
   }
 
-  if (ip_address) {
+  if (ip_address && sumo_private) {
+    // Sumo: the private server's path is a secret; it is never printed.
+  } else if (ip_address) {
     std::string message = base::StringPrintf(
         "\nDevTools listening on ws://%s%s\n", ip_address->ToString().c_str(),
         browser_guid.c_str());
@@ -482,6 +490,10 @@ static std::string_view GetMimeType(std::string_view filename) {
 
 void ServerWrapper::OnHttpRequest(int connection_id,
                                   const net::HttpServerRequestInfo& info) {
+  if (sumo_private_) {
+    server_->Send404(connection_id, kDevtoolsHttpHandlerTrafficAnnotation);
+    return;
+  }
   if (!RequestIsSafeToServe(info)) {
     Send500(connection_id,
             "Host header is specified and is not an IP address or localhost.");
@@ -702,8 +714,10 @@ void DevToolsHttpHandler::OnJsonRequest(
                                            : DevToolsManagerDelegate::kFrame,
                                    /*new_window=*/false);
     if (!agent_host) {
+      // Sumo: a refusal by the automation tab limit lands here too.
       SendJson(connection_id, net::HTTP_INTERNAL_SERVER_ERROR, std::nullopt,
-               "Could not create new page");
+               "Could not create new page. Sumo lets automation open 5 tabs "
+               "every 10 seconds: wait, then try again.");
       return;
     }
     delegate_->TargetCreatedFromHttpRequest(agent_host.get(), info.peer);
@@ -869,6 +883,13 @@ void DevToolsHttpHandler::OnWebSocketRequest(
     return;
   }
 
+  // Sumo: the private server answers only its own browser path, exactly.
+  if (mode_ == DevToolsAgentHost::RemoteDebuggingServerMode::kSumoPrivate &&
+      request.path != browser_guid_) {
+    Send404(connection_id);
+    return;
+  }
+
   // If we require user approval, we do not require guid.
   if (mode_ ==
       DevToolsAgentHost::RemoteDebuggingServerMode::kWithApprovalOnly) {
@@ -950,14 +971,24 @@ DevToolsHttpHandler::DevToolsHttpHandler(
     std::unique_ptr<DevToolsSocketFactory> socket_factory,
     const base::FilePath& output_directory,
     const base::FilePath& debug_frontend_dir,
-    DevToolsAgentHost::RemoteDebuggingServerMode mode)
+    DevToolsAgentHost::RemoteDebuggingServerMode mode,
+    const std::string& sumo_private_browser_path)
     : mode_(mode), delegate_(delegate) {
-  browser_guid_ =
-      delegate_->IsBrowserTargetDiscoverable()
-          ? kBrowserUrlPrefix
-          : base::StringPrintf(
-                "%s/%s", kBrowserUrlPrefix,
-                base::Uuid::GenerateRandomV4().AsLowercaseString().c_str());
+  const bool sumo_private =
+      mode_ == DevToolsAgentHost::RemoteDebuggingServerMode::kSumoPrivate;
+  if (sumo_private) {
+    CHECK(base::StartsWith(sumo_private_browser_path,
+                           std::string(kBrowserUrlPrefix) + "/",
+                           base::CompareCase::SENSITIVE));
+    browser_guid_ = sumo_private_browser_path;
+  } else {
+    browser_guid_ =
+        delegate_->IsBrowserTargetDiscoverable()
+            ? kBrowserUrlPrefix
+            : base::StringPrintf(
+                  "%s/%s", kBrowserUrlPrefix,
+                  base::Uuid::GenerateRandomV4().AsLowercaseString().c_str());
+  }
   std::unique_ptr<base::Thread> thread(
       new base::Thread(kDevToolsHandlerThreadName));
   base::Thread::Options options;
@@ -969,7 +1000,8 @@ DevToolsHttpHandler::DevToolsHttpHandler(
         base::BindOnce(&StartServerOnHandlerThread, weak_factory_.GetWeakPtr(),
                        std::move(thread), std::move(socket_factory),
                        output_directory, debug_frontend_dir, browser_guid_,
-                       delegate_->HasBundledFrontendResources()));
+                       delegate_->HasBundledFrontendResources(),
+                       sumo_private));
   }
   std::string remote_allow_origins = base::ToLowerASCII(
       base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
