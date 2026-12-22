diff --git a/chrome/browser/sumo/server/sumo_port_finder.cc b/chrome/browser/sumo/server/sumo_port_finder.cc
new file mode 100644
index 0000000000000000000000000000000000000000..d65e61798ef91b2aeb301c910fc210bfd11ba7ec
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_port_finder.cc
@@ -0,0 +1,192 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_port_finder.h"
+
+#include <memory>
+
+#include "base/logging.h"
+#include "build/build_config.h"
+#include "net/base/ip_address.h"
+#include "net/base/ip_endpoint.h"
+#include "net/base/net_errors.h"
+#include "net/base/port_util.h"
+#include "net/log/net_log_source.h"
+#include "net/socket/tcp_server_socket.h"
+#include "net/socket/tcp_socket.h"
+
+#if BUILDFLAG(IS_WIN)
+#include <windows.h>
+#include <winsock2.h>
+#include <ws2tcpip.h>
+
+#include <iphlpapi.h>
+
+#include <vector>
+
+#include "base/compiler_specific.h"
+#include "base/containers/span.h"
+#endif
+
+namespace sumo::server_utils {
+
+namespace {
+
+constexpr int kMaxPortAttempts = 100;
+constexpr int kMaxPort = 65535;
+
+#if BUILDFLAG(IS_WIN)
+bool IsAnyAddress(const MIB_TCPROW_OWNER_PID& row) {
+  return row.dwLocalAddr == INADDR_ANY;
+}
+
+bool IsAnyAddress(const MIB_TCP6ROW_OWNER_PID& row) {
+  return net::IPAddress(row.ucLocalAddr).IsZero();
+}
+
+// Looks for `port` among the system's listeners of one address family.
+template <typename Table>
+bool IsListeningOnAnyAddress(int port, ULONG family) {
+  // The table can grow between two calls, so the size is asked for again.
+  constexpr int kMaxAttempts = 3;
+  std::vector<uint8_t> buffer;
+  DWORD size = 0;
+  DWORD result = ERROR_INSUFFICIENT_BUFFER;
+  for (int i = 0; i < kMaxAttempts && result == ERROR_INSUFFICIENT_BUFFER;
+       ++i) {
+    buffer.resize(size);
+    result = ::GetExtendedTcpTable(buffer.empty() ? nullptr : buffer.data(),
+                                   &size, /*bOrder=*/FALSE, family,
+                                   TCP_TABLE_OWNER_PID_LISTENER, 0);
+  }
+  if (result != NO_ERROR || buffer.size() < sizeof(Table)) {
+    return false;
+  }
+
+  // SAFETY: Windows wrote the table into `buffer`: a count, then that many
+  // rows.
+  const auto* table =
+      UNSAFE_BUFFERS(reinterpret_cast<const Table*>(buffer.data()));
+  auto rows = UNSAFE_BUFFERS(base::span(&table->table[0], table->dwNumEntries));
+  for (const auto& row : rows) {
+    if (ntohs(static_cast<u_short>(row.dwLocalPort)) == port &&
+        IsAnyAddress(row)) {
+      return true;
+    }
+  }
+  return false;
+}
+#endif
+
+}  // namespace
+
+int FindAvailablePort(int starting_port,
+                      const std::set<int>& excluded,
+                      bool allow_reuse) {
+  LOG(INFO) << "sumo: Finding port starting from " << starting_port;
+
+  for (int i = 0; i < kMaxPortAttempts; i++) {
+    int port_to_try = starting_port + i;
+
+    if (port_to_try > kMaxPort) {
+      break;
+    }
+
+    if (excluded.count(port_to_try) > 0) {
+      continue;
+    }
+
+    if (IsPortAvailable(port_to_try, allow_reuse)) {
+      if (port_to_try != starting_port) {
+        LOG(INFO) << "sumo: Port " << starting_port
+                  << " was in use or excluded, using " << port_to_try
+                  << " instead";
+      } else {
+        LOG(INFO) << "sumo: Using port " << port_to_try;
+      }
+      return port_to_try;
+    }
+  }
+
+  LOG(WARNING) << "sumo: Could not find available port after "
+               << kMaxPortAttempts << " attempts, using " << starting_port
+               << " anyway";
+  return starting_port;
+}
+
+bool IsPortAvailable(int port, bool allow_reuse) {
+  if (!net::IsPortValid(port) || port == 0) {
+    return false;
+  }
+
+  if (net::IsWellKnownPort(port)) {
+    return false;
+  }
+
+  if (!net::IsPortAllowedForScheme(port, "http")) {
+    return false;
+  }
+
+#if BUILDFLAG(IS_WIN)
+  // Windows lets 127.0.0.1 share a port with a program that listens on every
+  // address, and Sumo would then answer that program's local connections.
+  if (IsListeningOnAllAddresses(port)) {
+    return false;
+  }
+#endif
+
+  if (allow_reuse) {
+    // Use TCPServerSocket which sets SO_REUSEADDR, allowing bind to succeed
+    // even when the port is in TIME_WAIT (e.g. after a crash). It listens where
+    // the port's real owner does, on 127.0.0.1: listening on every address,
+    // even for a moment, makes Windows Firewall ask the user.
+    auto socket =
+        std::make_unique<net::TCPServerSocket>(nullptr, net::NetLogSource());
+    int result =
+        socket->ListenWithAddressAndPort("127.0.0.1", port, /*backlog=*/1);
+    return result == net::OK;
+  }
+
+  // Use TCPSocket directly instead of TCPServerSocket to avoid SO_REUSEADDR.
+  // TCPServerSocket::Listen() calls SetDefaultOptionsForServer() which sets
+  // SO_REUSEADDR, allowing bind to succeed even when another socket is bound
+  // to 0.0.0.0 (especially on macOS). By using TCPSocket directly and NOT
+  // calling SetDefaultOptionsForServer(), we get accurate port availability.
+
+  // Try binding to IPv4 localhost
+  auto socket = net::TCPSocket::Create(nullptr, nullptr, net::NetLogSource());
+  int result = socket->Open(net::ADDRESS_FAMILY_IPV4);
+  if (result != net::OK) {
+    return false;
+  }
+  result = socket->Bind(net::IPEndPoint(net::IPAddress::IPv4Localhost(), port));
+  socket->Close();
+  if (result != net::OK) {
+    return false;
+  }
+
+  // Try binding to IPv6 localhost
+  auto socket6 = net::TCPSocket::Create(nullptr, nullptr, net::NetLogSource());
+  result = socket6->Open(net::ADDRESS_FAMILY_IPV6);
+  if (result != net::OK) {
+    return false;
+  }
+  result =
+      socket6->Bind(net::IPEndPoint(net::IPAddress::IPv6Localhost(), port));
+  socket6->Close();
+  if (result != net::OK) {
+    return false;
+  }
+
+  return true;
+}
+
+#if BUILDFLAG(IS_WIN)
+bool IsListeningOnAllAddresses(int port) {
+  return IsListeningOnAnyAddress<MIB_TCPTABLE_OWNER_PID>(port, AF_INET) ||
+         IsListeningOnAnyAddress<MIB_TCP6TABLE_OWNER_PID>(port, AF_INET6);
+}
+#endif
+
+}  // namespace sumo::server_utils
