diff --git a/chrome/browser/sumo/core/sumo_product_state.cc b/chrome/browser/sumo/core/sumo_product_state.cc
new file mode 100644
index 0000000000000000000000000000000000000000..692e82d8dc8c92af4c877ed6fd29772da3a1d6b2
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_product_state.cc
@@ -0,0 +1,93 @@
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
+#include "base/files/file_path.h"
+#include "base/files/file_util.h"
+#include "base/logging.h"
+#include "base/path_service.h"
+#include "base/strings/string_util.h"
+#include "build/build_config.h"
+#include "chrome/common/chrome_paths.h"
+#include "chrome/common/chrome_paths_internal.h"
+
+namespace sumo {
+namespace {
+
+constexpr base::cstring_view kSumoDirectoryEnvironment = "SUMO_DIR";
+constexpr base::FilePath::StringViewType kSumoDirectoryName =
+    FILE_PATH_LITERAL(".sumo");
+
+bool IsSameFolder(const base::FilePath& one, const base::FilePath& other) {
+  const auto same = [](const base::FilePath& a, const base::FilePath& b) {
+#if BUILDFLAG(IS_WIN) || BUILDFLAG(IS_MAC)
+    return base::FilePath::CompareEqualIgnoreCase(a.value(), b.value());
+#else
+    return a == b;
+#endif
+  };
+  if (same(one.StripTrailingSeparators(), other.StripTrailingSeparators())) {
+    return true;
+  }
+  // One folder can have several names: a link, a short Windows name.
+  base::FilePath real_one;
+  base::FilePath real_other;
+  return base::NormalizeFilePath(one, &real_one) &&
+         base::NormalizeFilePath(other, &real_other) &&
+         same(real_one, real_other);
+}
+
+// The data folder given with --user-data-dir; empty for the user's usual one.
+base::FilePath GetSeparateDataFolder() {
+  base::FilePath current;
+  base::FilePath usual;
+  if (!base::PathService::Get(chrome::DIR_USER_DATA, &current) ||
+      !chrome::GetDefaultUserDataDirectory(&usual) ||
+      IsSameFolder(current, usual)) {
+    return base::FilePath();
+  }
+  return current;
+}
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
+      LOG(WARNING) << "sumo: Ignoring relative " << environment_name.c_str()
+                   << " override: " << path;
+    }
+  }
+
+  // Chats, providers and sign-ins of a separate data folder stay in it.
+  const base::FilePath separate = GetSeparateDataFolder();
+  if (!separate.empty()) {
+    return separate.Append(kSumoDirectoryName).AppendASCII("assistant");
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
