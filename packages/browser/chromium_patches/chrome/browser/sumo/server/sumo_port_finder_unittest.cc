diff --git a/chrome/browser/sumo/server/sumo_port_finder_unittest.cc b/chrome/browser/sumo/server/sumo_port_finder_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..41939ba64948514758fcde88d2f39b4b13f51e5d
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_port_finder_unittest.cc
@@ -0,0 +1,104 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_port_finder.h"
+
+#include <optional>
+#include <set>
+
+#include "build/build_config.h"
+#include "net/base/ip_address.h"
+#include "net/base/ip_endpoint.h"
+#include "net/base/net_errors.h"
+#include "net/log/net_log_source.h"
+#include "net/socket/tcp_server_socket.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo::server_utils {
+namespace {
+
+// Listens on `address` at a free port and returns that port, 0 on failure.
+int ListenOn(net::TCPServerSocket& socket, const net::IPAddress& address) {
+  net::IPEndPoint local;
+  if (socket.Listen(net::IPEndPoint(address, 0), /*backlog=*/1,
+                    /*ipv6_only=*/std::nullopt) != net::OK ||
+      socket.GetLocalAddress(&local) != net::OK) {
+    return 0;
+  }
+  return local.port();
+}
+
+TEST(ServerUtilsPortTest, IsPortAvailable_RejectsInvalidPorts) {
+  EXPECT_FALSE(IsPortAvailable(0));
+  EXPECT_FALSE(IsPortAvailable(-1));
+  EXPECT_FALSE(IsPortAvailable(65536));
+}
+
+TEST(ServerUtilsPortTest, IsPortAvailable_RejectsWellKnownPorts) {
+  // Well-known ports (0-1023) should be rejected
+  EXPECT_FALSE(IsPortAvailable(80));
+  EXPECT_FALSE(IsPortAvailable(443));
+  EXPECT_FALSE(IsPortAvailable(22));
+}
+
+TEST(ServerUtilsPortTest, FindAvailablePort_RespectsExcludedPorts) {
+  std::set<int> excluded;
+  excluded.insert(9000);
+  excluded.insert(9001);
+  excluded.insert(9002);
+
+  int found = FindAvailablePort(9000, excluded);
+
+  // Should not return any excluded port
+  EXPECT_EQ(excluded.find(found), excluded.end());
+
+  // Should be >= starting port or fall back gracefully
+  EXPECT_GT(found, 0);
+}
+
+TEST(ServerUtilsPortTest, FindAvailablePort_StartsFromGivenPort) {
+  std::set<int> excluded;
+
+  int found = FindAvailablePort(10000, excluded);
+
+  // Should find a port >= starting port (assuming 10000+ is available)
+  EXPECT_GE(found, 10000);
+}
+
+TEST(ServerUtilsPortTest, IsPortAvailable_RefusesAPortHeldOn127001) {
+  net::TCPServerSocket holder(nullptr, net::NetLogSource());
+  const int port = ListenOn(holder, net::IPAddress::IPv4Localhost());
+  ASSERT_GT(port, 0);
+
+  EXPECT_FALSE(IsPortAvailable(port, /*allow_reuse=*/true));
+}
+
+#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_WIN)
+// A probe that listens on every address makes Windows Firewall ask the user at
+// a new install's first start. 127.0.0.2 is held here: a probe of 127.0.0.1
+// doesn't meet it, a probe of 0.0.0.0 is refused (so this test never listens
+// beyond this computer, whatever the probe does).
+TEST(ServerUtilsPortTest, IsPortAvailable_ProbesThisComputerOnly) {
+  net::TCPServerSocket holder(nullptr, net::NetLogSource());
+  const int port = ListenOn(holder, net::IPAddress(127, 0, 0, 2));
+  ASSERT_GT(port, 0);
+
+  EXPECT_TRUE(IsPortAvailable(port, /*allow_reuse=*/true));
+}
+#endif
+
+#if BUILDFLAG(IS_WIN)
+TEST(ServerUtilsPortTest, IsListeningOnAllAddresses) {
+  // Windows' own RPC service, on every PC.
+  EXPECT_TRUE(IsListeningOnAllAddresses(135));
+
+  net::TCPServerSocket holder(nullptr, net::NetLogSource());
+  const int port = ListenOn(holder, net::IPAddress::IPv4Localhost());
+  ASSERT_GT(port, 0);
+  EXPECT_FALSE(IsListeningOnAllAddresses(port));
+}
+#endif
+
+}  // namespace
+}  // namespace sumo::server_utils
