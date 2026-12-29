diff --git a/chrome/browser/sumo/server/process_controller_impl.cc b/chrome/browser/sumo/server/process_controller_impl.cc
new file mode 100644
index 0000000000000000000000000000000000000000..03fa9dce5c0287bf71b8353024e5c7dec5bf4902
--- /dev/null
+++ b/chrome/browser/sumo/server/process_controller_impl.cc
@@ -0,0 +1,175 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/process_controller_impl.h"
+
+#include <optional>
+
+#include "base/command_line.h"
+#include "base/files/file_util.h"
+#include "base/json/json_writer.h"
+#include "base/logging.h"
+#include "build/build_config.h"
+#include "chrome/browser/sumo/server/server_process_launcher.h"
+#include "chrome/browser/sumo/server/sumo_server_utils.h"
+
+#if BUILDFLAG(IS_POSIX)
+#include <signal.h>
+#endif
+
+namespace sumo {
+
+namespace {
+
+base::FilePath WriteConfigJson(const ServerLaunchConfig& config,
+                               const base::FilePath& actual_resources_dir) {
+  base::FilePath config_path =
+      config.paths.execution.Append(config.config_file_name);
+
+  base::DictValue root = BuildServerConfigJson(config, actual_resources_dir);
+
+  std::optional<std::string> json_output = base::WriteJson(root);
+  if (!json_output.has_value()) {
+    LOG(ERROR) << "sumo: Failed to serialize " << config.log_name
+               << " config to JSON";
+    return base::FilePath();
+  }
+
+  if (!base::WriteFile(config_path, json_output.value())) {
+    LOG(ERROR) << "sumo: Failed to write " << config.log_name
+               << " config file: " << config_path;
+    return base::FilePath();
+  }
+
+  LOG(INFO) << "sumo: Wrote " << config.log_name << " config to "
+            << config_path;
+  return config_path;
+}
+
+}  // namespace
+
+ProcessControllerImpl::ProcessControllerImpl() = default;
+
+ProcessControllerImpl::~ProcessControllerImpl() = default;
+
+LaunchResult ProcessControllerImpl::Launch(const ServerLaunchConfig& config) {
+  LaunchResult result;
+  base::FilePath actual_exe_path = config.paths.exe;
+  base::FilePath actual_code_path = config.paths.code;
+  base::FilePath actual_resources_dir = config.paths.resources;
+
+  // Check that the selected files exist, fall back to bundled if not
+  if (!base::PathExists(actual_exe_path) ||
+      (!actual_code_path.empty() && !base::PathExists(actual_code_path))) {
+    LOG(WARNING) << "sumo: Not found: " << actual_exe_path << " "
+                 << actual_code_path << ", falling back to bundled";
+    actual_exe_path = config.paths.fallback_exe;
+    actual_code_path.clear();
+    actual_resources_dir = config.paths.fallback_resources;
+    result.used_fallback = true;
+
+    if (!base::PathExists(actual_exe_path)) {
+      LOG(ERROR) << "sumo: Bundled binary also not found at: "
+                 << actual_exe_path;
+      return result;
+    }
+  }
+
+  if (config.paths.execution.empty()) {
+    LOG(ERROR) << "sumo: Execution directory path is empty";
+    return result;
+  }
+
+  // Ensure execution directory exists (blocking I/O)
+  if (!base::CreateDirectory(config.paths.execution)) {
+    LOG(ERROR) << "sumo: Failed to create execution directory at: "
+               << config.paths.execution;
+    return result;
+  }
+
+  base::FilePath config_path = WriteConfigJson(config, actual_resources_dir);
+  if (config_path.empty()) {
+    LOG(ERROR) << "sumo: Failed to write config file, aborting launch";
+    return result;
+  }
+
+  base::CommandLine cmd(actual_exe_path);
+  if (!actual_code_path.empty()) {
+    // Before every other argument: the program looks for it there.
+    cmd.AppendSwitchPath(kServerCodeSwitch, actual_code_path);
+  }
+  cmd.AppendSwitchPath("config", config_path);
+
+  result.process = LaunchServerProcess(cmd, config.environment);
+  return result;
+}
+
+void ProcessControllerImpl::Terminate(base::Process* process, bool wait) {
+  if (!process || !process->IsValid()) {
+    return;
+  }
+
+  LOG(INFO) << "sumo: Terminating process with SIGKILL (PID: " << process->Pid()
+            << ", wait: " << (wait ? "true" : "false") << ")";
+
+#if BUILDFLAG(IS_POSIX)
+  base::ProcessId pid = process->Pid();
+  if (kill(pid, SIGKILL) != 0) {
+    PLOG(ERROR) << "sumo: Failed to send SIGKILL to PID " << pid;
+  } else if (wait) {
+    // Blocking wait - caller must ensure this runs on a thread with MayBlock()
+    int exit_code = 0;
+    if (process->WaitForExit(&exit_code)) {
+      LOG(INFO) << "sumo: Process killed successfully";
+    } else {
+      LOG(WARNING) << "sumo: WaitForExit failed";
+    }
+  } else {
+    LOG(INFO) << "sumo: SIGKILL sent (not waiting for exit)";
+  }
+#else
+  // Windows: Terminate with wait parameter
+  bool terminated = process->Terminate(0, wait);
+  if (terminated) {
+    LOG(INFO) << "sumo: Process terminated successfully";
+  } else {
+    LOG(ERROR) << "sumo: Failed to terminate process";
+  }
+#endif
+}
+
+bool ProcessControllerImpl::WaitForExitWithTimeout(base::Process* process,
+                                                   base::TimeDelta timeout,
+                                                   int* exit_code) {
+  if (!process || !process->IsValid()) {
+    return true;  // No process to wait for
+  }
+
+  LOG(INFO) << "sumo: Waiting for process exit (PID: " << process->Pid()
+            << ", timeout: " << timeout.InSeconds() << "s)";
+
+  bool exited = process->WaitForExitWithTimeout(timeout, exit_code);
+  if (exited) {
+    LOG(INFO) << "sumo: Process exited with code " << *exit_code;
+  } else {
+    LOG(INFO) << "sumo: Process did not exit within timeout";
+  }
+  return exited;
+}
+
+bool ProcessControllerImpl::Exists(base::ProcessId pid) {
+  return server_utils::ProcessExists(pid);
+}
+
+std::optional<int64_t> ProcessControllerImpl::GetCreationTime(
+    base::ProcessId pid) {
+  return server_utils::GetProcessCreationTime(pid);
+}
+
+bool ProcessControllerImpl::Kill(base::ProcessId pid,
+                                 base::TimeDelta graceful_timeout) {
+  return server_utils::KillProcess(pid, graceful_timeout);
+}
+
+}  // namespace sumo
