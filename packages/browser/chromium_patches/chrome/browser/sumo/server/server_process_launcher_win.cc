diff --git a/chrome/browser/sumo/server/server_process_launcher_win.cc b/chrome/browser/sumo/server/server_process_launcher_win.cc
new file mode 100644
index 0000000000000000000000000000000000000000..d1e73d84a37f82cbed48d9447242c1b542882d0f
--- /dev/null
+++ b/chrome/browser/sumo/server/server_process_launcher_win.cc
@@ -0,0 +1,94 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/server_process_launcher.h"
+
+#include <windows.h>
+
+#include <cwchar>
+#include <map>
+#include <string>
+#include <string_view>
+
+#include "base/command_line.h"
+#include "base/logging.h"
+#include "base/strings/string_util.h"
+#include "base/strings/utf_string_conversions.h"
+#include "base/threading/scoped_thread_priority.h"
+#include "base/win/scoped_process_information.h"
+#include "base/win/startup_information.h"
+
+namespace sumo {
+
+namespace {
+
+// The browser's environment block with `environment` added (a variable of the
+// same name is replaced): "A=1\0B=2\0\0".
+std::wstring EnvironmentBlockWith(
+    const std::map<std::string, std::string>& environment) {
+  std::wstring block;
+  if (wchar_t* current = ::GetEnvironmentStringsW()) {
+    for (const wchar_t* entry = current; *entry;
+         entry += wcslen(entry) + 1) {
+      const std::wstring_view view(entry);
+      // Names may start with '=' (a drive's current folder); look past it.
+      const size_t equals = view.find(L'=', 1);
+      const std::wstring_view name = view.substr(0, equals);
+      bool replaced = false;
+      for (const auto& [our_name, value] : environment) {
+        if (base::EqualsCaseInsensitiveASCII(name,
+                                             base::UTF8ToWide(our_name))) {
+          replaced = true;
+          break;
+        }
+      }
+      if (!replaced) {
+        block.append(view);
+        block.push_back(L'\0');
+      }
+    }
+    ::FreeEnvironmentStringsW(current);
+  }
+  for (const auto& [name, value] : environment) {
+    block.append(base::UTF8ToWide(name));
+    block.push_back(L'=');
+    block.append(base::UTF8ToWide(value));
+    block.push_back(L'\0');
+  }
+  block.push_back(L'\0');
+  return block;
+}
+
+}  // namespace
+
+base::Process LaunchServerProcess(
+    const base::CommandLine& command_line,
+    const std::map<std::string, std::string>& environment) {
+  base::win::StartupInformation startup_info;
+  STARTUPINFO* startup_info_ptr = startup_info.startup_info();
+  startup_info_ptr->dwFlags |= STARTF_USESHOWWINDOW;
+  startup_info_ptr->wShowWindow = SW_HIDE;
+
+  PROCESS_INFORMATION raw_process_info = {};
+  std::wstring writable_command_line = command_line.GetCommandLineString();
+  std::wstring environment_block;
+  DWORD flags = CREATE_NO_WINDOW;
+  if (!environment.empty()) {
+    environment_block = EnvironmentBlockWith(environment);
+    flags |= CREATE_UNICODE_ENVIRONMENT;
+  }
+  SCOPED_MAY_LOAD_LIBRARY_AT_BACKGROUND_PRIORITY();
+  if (!::CreateProcessW(
+          nullptr, writable_command_line.data(), nullptr, nullptr, FALSE, flags,
+          environment.empty() ? nullptr : environment_block.data(), nullptr,
+          startup_info_ptr, &raw_process_info)) {
+    DPLOG(ERROR) << "sumo: Failed to launch managed server";
+    return base::Process();
+  }
+
+  base::win::ScopedProcessInformation process_info(raw_process_info);
+  return base::Process(process_info.TakeProcessHandle());
+}
+
+}  // namespace sumo
