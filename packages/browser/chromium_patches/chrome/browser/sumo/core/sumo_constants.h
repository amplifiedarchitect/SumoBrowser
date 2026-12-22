diff --git a/chrome/browser/sumo/core/sumo_constants.h b/chrome/browser/sumo/core/sumo_constants.h
new file mode 100644
index 0000000000000000000000000000000000000000..99d0bb102fed8e581ce139d989f684651cf630d4
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_constants.h
@@ -0,0 +1,163 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CORE_SUMO_CONSTANTS_H_
+#define CHROME_BROWSER_SUMO_CORE_SUMO_CONSTANTS_H_
+
+#include <cstddef>
+#include <string>
+#include <string_view>
+#include <vector>
+
+#include "base/command_line.h"
+#include "chrome/browser/sumo/core/sumo_switches.h"
+#include "chrome/browser/sumo_update/buildflags.h"
+
+namespace sumo {
+
+inline bool IsURLOverridesDisabled() {
+  return base::CommandLine::ForCurrentProcess()->HasSwitch(
+      kDisableUrlOverrides);
+}
+
+// Bundled-extension catalog and updates come from Sumo's server only in the
+// official build (chrome/browser/sumo_update). A build from the source has no
+// catalog URL (the maintainer skips an invalid URL without a request) and a
+// data: update URL, which Chromium's extension downloader skips; an empty one
+// would fall back to the Chrome Web Store. Sumo has one channel, so alpha
+// names the same files.
+#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
+inline constexpr char kSumoConfigUrl[] =
+    "https://amplifiedarchitect.com/sumo/extensions/extensions.json";
+inline constexpr char kSumoUpdateUrl[] =
+    "https://amplifiedarchitect.com/sumo/extensions/update-manifest.xml";
+#else
+inline constexpr char kSumoConfigUrl[] = "";
+inline constexpr char kSumoUpdateUrl[] = "data:,";
+#endif
+inline constexpr const char* kSumoAlphaConfigUrl = kSumoConfigUrl;
+inline constexpr const char* kSumoAlphaUpdateUrl = kSumoUpdateUrl;
+
+// Agent Extension ID (gn sumo_agent_extension_id: Sumo's key, or a contributor's developer key)
+inline constexpr char kAgentExtensionId[] =
+    BUILDFLAG(SUMO_AGENT_EXTENSION_ID);
+
+// The one extension that may call chrome.sumo and reach the agent server.
+inline bool IsAgentExtension(std::string_view extension_id) {
+  return extension_id == kAgentExtensionId;
+}
+
+// chrome://sumo host constant
+inline constexpr char kSumoHost[] = "sumo";
+
+struct SumoURLRoute {
+  const char* virtual_path;
+  const char* extension_id;
+  const char* extension_page;
+  const char* extension_hash;
+};
+
+// Sumo ships one extension of its own: the agent.
+inline std::vector<std::string> GetActiveSumoExtensionIds() {
+  return {kAgentExtensionId};
+}
+
+inline constexpr SumoURLRoute kSumoURLRoutes[] = {
+    {"/settings", kAgentExtensionId, "app.html", "/settings"},
+    {"/mcp", kAgentExtensionId, "app.html", "/mcp"},
+    {"/onboarding", kAgentExtensionId, "app.html", "/onboarding"},
+};
+
+inline constexpr size_t kSumoURLRoutesCount =
+    sizeof(kSumoURLRoutes) / sizeof(kSumoURLRoutes[0]);
+
+inline const SumoURLRoute* FindSumoRoute(std::string_view path) {
+  for (const auto& route : kSumoURLRoutes) {
+    if (path == route.virtual_path &&
+        IsAgentExtension(route.extension_id)) {
+      return &route;
+    }
+  }
+  return nullptr;
+}
+
+inline std::string GetSumoExtensionURL(std::string_view virtual_path) {
+  if (IsURLOverridesDisabled()) {
+    return std::string();
+  }
+  const SumoURLRoute* route = FindSumoRoute(virtual_path);
+  if (!route) {
+    return std::string();
+  }
+  std::string url = std::string("chrome-extension://") + route->extension_id +
+                    "/" + route->extension_page;
+  if (route->extension_hash[0] != '\0') {
+    url += "#";
+    url += route->extension_hash;
+  }
+  return url;
+}
+
+inline std::string GetSumoVirtualURL(std::string_view extension_id,
+                                          std::string_view extension_path,
+                                          std::string_view extension_ref) {
+  if (IsURLOverridesDisabled()) {
+    return std::string();
+  }
+
+  // Normalize ref - strip leading slash if present (handles both #ai and #/ai)
+  std::string normalized_ref(extension_ref);
+  if (!normalized_ref.empty() && normalized_ref[0] == '/') {
+    normalized_ref = normalized_ref.substr(1);
+  }
+
+  const SumoURLRoute* fallback_route = nullptr;
+
+  for (const auto& route : kSumoURLRoutes) {
+    if (!IsAgentExtension(route.extension_id)) {
+      continue;
+    }
+
+    if (extension_id != route.extension_id) {
+      continue;
+    }
+
+    // Compare path (handle leading slash)
+    std::string route_path = std::string("/") + route.extension_page;
+    if (extension_path != route_path &&
+        extension_path != route.extension_page) {
+      continue;
+    }
+
+    // Exact hash match - normalize route hash the same way (strip leading /)
+    std::string normalized_hash(route.extension_hash);
+    if (!normalized_hash.empty() && normalized_hash[0] == '/') {
+      normalized_hash = normalized_hash.substr(1);
+    }
+    if (normalized_ref == normalized_hash) {
+      return std::string("chrome://") + kSumoHost + route.virtual_path;
+    }
+
+    // Track fallback: route with empty hash for same page
+    if (route.extension_hash[0] == '\0') {
+      fallback_route = &route;
+    }
+  }
+
+  // No exact match - use fallback if available
+  if (fallback_route) {
+    return std::string("chrome://") + kSumoHost +
+           fallback_route->virtual_path;
+  }
+
+  return std::string();
+}
+
+// Sentry crash reporting
+inline constexpr char kSentryMinidumpUrl[] =
+    "";
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_CONSTANTS_H_
