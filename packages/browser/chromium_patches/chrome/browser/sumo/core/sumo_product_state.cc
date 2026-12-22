diff --git a/chrome/browser/sumo/core/sumo_product_state.cc b/chrome/browser/sumo/core/sumo_product_state.cc
new file mode 100644
index 0000000000000000000000000000000000000000..1cc7c8e343aba348fa32d829b537224b61f0bfb1
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_product_state.cc
@@ -0,0 +1,51 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/core/sumo_product_state.h"
+
+#include <optional>
+#include <string>
+#include <string_view>
+
+#include "base/base_paths.h"
+#include "base/environment.h"
+#include "base/logging.h"
+#include "base/path_service.h"
+#include "base/strings/string_util.h"
+
+namespace sumo {
+namespace {
+
+constexpr base::cstring_view kSumoDirectoryEnvironment = "SUMO_DIR";
+constexpr base::FilePath::StringViewType kSumoDirectoryName =
+    FILE_PATH_LITERAL(".sumo");
+
+}  // namespace
+
+base::FilePath GetProductStateDirectory(Product product) {
+  const base::cstring_view environment_name = kSumoDirectoryEnvironment;
+  std::optional<std::string> override =
+      base::Environment::Create()->GetVar(environment_name);
+  if (override.has_value()) {
+    const std::string_view trimmed =
+        base::TrimWhitespaceASCII(*override, base::TRIM_ALL);
+    if (!trimmed.empty()) {
+      base::FilePath path = base::FilePath::FromUTF8Unsafe(trimmed);
+      if (path.IsAbsolute()) {
+        return path;
+      }
+      LOG(WARNING) << "sumo: Ignoring relative "
+                   << environment_name.c_str() << " override: " << path;
+    }
+  }
+
+  base::FilePath home;
+  if (!base::PathService::Get(base::DIR_HOME, &home)) {
+    LOG(ERROR) << "sumo: Failed to resolve the product state root";
+    return base::FilePath();
+  }
+  return home.Append(kSumoDirectoryName);
+}
+
+}  // namespace sumo
