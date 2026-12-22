diff --git a/chrome/browser/sumo/server/sumo_server_proxy.h b/chrome/browser/sumo/server/sumo_server_proxy.h
new file mode 100644
index 0000000000000000000000000000000000000000..e1ddd7aa3f3f6e1094643666b9f18bb4e10ab729
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_proxy.h
@@ -0,0 +1,122 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_PROXY_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_PROXY_H_
+
+#include <cstddef>
+#include <cstdint>
+#include <memory>
+#include <string>
+#include <string_view>
+
+#include "base/containers/flat_map.h"
+#include "base/memory/weak_ptr.h"
+#include "base/threading/thread_checker.h"
+#include "net/base/ip_endpoint.h"
+
+namespace net {
+class StreamSocket;
+class TCPServerSocket;
+}  // namespace net
+
+namespace sumo {
+
+// How the MCP port judges one request's head (exposed for tests).
+namespace mcp_port {
+
+enum class Verdict {
+  kPass,
+  kBadRequest,    // 400: not plain, strict HTTP/1.1 (see CheckRequestHead)
+  kUnauthorized,  // 401: no "Authorization: Bearer <MCP key>"
+  kNotFound,      // 404: not /mcp
+};
+
+struct CheckedHead {
+  Verdict verdict = Verdict::kBadRequest;
+  // For kPass: the head to send to the agent server. Authorization and every
+  // X-Sumo-* header but X-Sumo-Internal-Lease are taken off, and
+  // "X-Sumo-Key: <launch key>" and "X-Sumo-Mcp-Port: <MCP port key>" are
+  // added.
+  std::string forwarded_head;
+  // For kPass: the body's length (Content-Length, else 0).
+  uint64_t body_length = 0;
+};
+
+// The largest head the MCP port reads.
+inline constexpr size_t kMaxHeadBytes = 64 * 1024;
+
+// `head` is one request's head, up to and including its blank line. It
+// passes only when every line ends in CRLF (no bare CR or LF, no folded
+// lines), it has at most one Content-Length and no Transfer-Encoding or
+// Upgrade, it carries exactly one "Authorization: Bearer <mcp_key>" (compared
+// in constant time; an empty mcp_key lets nothing pass) and its target is
+// /mcp or /mcp?query.
+CheckedHead CheckRequestHead(std::string_view head,
+                             std::string_view mcp_key,
+                             std::string_view launch_key,
+                             std::string_view mcp_port_key);
+
+}  // namespace mcp_port
+
+// The MCP port (release-plan §1 "Ports and keys"). It listens on 127.0.0.1
+// only and passes a request on to the agent server only when it is for /mcp
+// and carries "Authorization: Bearer <MCP key>". Every request on a
+// connection is read and checked, not only the first, because the agent
+// server keeps connections open. The agent server gets Sumo's launch key in
+// place of the MCP key, so it hears only from Sumo's own parts. Responses are
+// copied back unchanged.
+class SumoServerProxy {
+ public:
+  SumoServerProxy();
+  ~SumoServerProxy();
+
+  SumoServerProxy(const SumoServerProxy&) = delete;
+  SumoServerProxy& operator=(const SumoServerProxy&) = delete;
+
+  // Binds 127.0.0.1:`port` (0: any free port) and starts accepting.
+  bool Start(int port);
+  void Stop();
+
+  void SetBackendPort(int port);
+
+  // The key a client must send. A new key closes every open connection, so
+  // the old key ends at once. While it is empty nothing passes.
+  void SetMcpKey(std::string key);
+
+  // The agent server's per-launch keys, added to every request passed on:
+  // the launch key, and the MCP port's own key (the agent server serves /mcp
+  // to this port alone).
+  void SetAgentServerKeys(std::string launch_key, std::string mcp_port_key);
+
+  int GetPort() const { return bound_port_; }
+  size_t GetConnectionCountForTesting() const { return connections_.size(); }
+
+ private:
+  class Connection;
+
+  void StartAccept();
+  void OnAccept(int result);
+  void StartConnection(std::unique_ptr<net::StreamSocket> client_socket);
+  void OnConnectionFinished(int connection_id);
+
+  std::unique_ptr<net::TCPServerSocket> listener_;
+  std::unique_ptr<net::StreamSocket> pending_accept_socket_;
+  net::IPEndPoint pending_peer_address_;
+  base::flat_map<int, std::unique_ptr<Connection>> connections_;
+  int next_connection_id_ = 1;
+  int backend_port_ = 0;
+  int bound_port_ = 0;
+  std::string mcp_key_;
+  std::string launch_key_;
+  std::string mcp_port_key_;
+
+  THREAD_CHECKER(thread_checker_);
+
+  base::WeakPtrFactory<SumoServerProxy> weak_factory_{this};
+};
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_PROXY_H_
