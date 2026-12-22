diff --git a/net/socket/socks_connect_job.cc b/net/socket/socks_connect_job.cc
index 53b088a70781fc9bed73f0b00aa5986578bc2c40..5ae16436ccba4bf2415c2411931b049b87d9bf26 100644
--- a/net/socket/socks_connect_job.cc
+++ b/net/socket/socks_connect_job.cc
@@ -11,6 +11,8 @@
 #include "base/functional/bind.h"
 #include "net/base/net_errors.h"
 #include "net/base/port_util.h"
+#include "net/base/network_anonymization_key.h"
+#include "net/base/schemeful_site.h"
 #include "net/log/net_log_source_type.h"
 #include "net/log/net_log_with_source.h"
 #include "net/socket/client_socket_factory.h"
@@ -22,6 +24,13 @@
 
 namespace net {
 
+namespace {
+// Sumo: the Tor proxy config's annotation (chrome/browser/sumo_tor/
+// sumo_tor_profile.cc); only its unique id is hashed, so the ids must match.
+constexpr NetworkTrafficAnnotationTag kSumoTorProxyAnnotation =
+    DefineNetworkTrafficAnnotation("sumo_tor_proxy", "Sumo Tor window");
+}  // namespace
+
 // SOCKSConnectJobs will time out if the SOCKS handshake takes longer than this.
 static constexpr base::TimeDelta kSOCKSConnectJobTimeout = base::Seconds(30);
 
@@ -186,9 +195,21 @@ int SOCKSConnectJob::DoSOCKSConnect() {
 
   // Add a SOCKS connection on top of the tcp socket.
   if (socks_params_->is_socks_v5()) {
-    socket_ = std::make_unique<SOCKS5ClientSocket>(
+    auto socks5 = std::make_unique<SOCKS5ClientSocket>(
         transport_connect_job_->PassSocket(), socks_params_->destination(),
         socks_params_->traffic_annotation());
+    // Sumo: a Tor window's connection carries the page's site as the SOCKS
+    // username, so Tor gives each site its own circuits (IsolateSOCKSAuth).
+    // Only connections through the Tor proxy, recognized by its annotation.
+    const std::optional<SchemefulSite>& top_frame_site =
+        socks_params_->network_anonymization_key().GetTopFrameSite();
+    if (socks_params_->traffic_annotation().unique_id_hash_code ==
+            kSumoTorProxyAnnotation.unique_id_hash_code &&
+        top_frame_site && !top_frame_site->opaque()) {
+      socks5->SetUsernamePassword(std::string(top_frame_site->GetURL().host()),
+                                  "sumo");
+    }
+    socket_ = std::move(socks5);
   } else {
     auto socks_socket = std::make_unique<SOCKSClientSocket>(
         transport_connect_job_->PassSocket(), socks_params_->destination(),
