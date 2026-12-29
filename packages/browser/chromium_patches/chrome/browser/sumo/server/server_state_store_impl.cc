diff --git a/chrome/browser/sumo/server/server_state_store_impl.cc b/chrome/browser/sumo/server/server_state_store_impl.cc
new file mode 100644
index 0000000000000000000000000000000000000000..54061ea3b76e0d2f2834545cb664a0d0a2a148e6
--- /dev/null
+++ b/chrome/browser/sumo/server/server_state_store_impl.cc
@@ -0,0 +1,267 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/server_state_store_impl.h"
+
+#include "base/check.h"
+#include "base/command_line.h"
+#include "base/files/file.h"
+#include "base/files/file_util.h"
+#include "base/files/scoped_temp_dir.h"
+#include "base/functional/bind.h"
+#include "base/functional/callback_helpers.h"
+#include "base/logging.h"
+#include "base/process/launch.h"
+#include "base/process/process.h"
+#include "base/strings/string_util.h"
+#include "base/task/thread_pool.h"
+#include "build/build_config.h"
+#include "chrome/browser/sumo/server/server_version_store.h"
+#include "chrome/browser/sumo/server/sumo_server_config.h"
+#include "chrome/browser/sumo/server/sumo_server_constants.h"
+
+#if BUILDFLAG(IS_WIN)
+#include <windows.h>
+#else
+#include <signal.h>
+#include <unistd.h>
+#endif
+
+namespace sumo {
+
+namespace {
+
+constexpr base::TimeDelta kVersionProbeTimeout = base::Seconds(10);
+constexpr size_t kMaxVersionOutput = 4096;
+
+// --version starts a separate process, not the serving process. Probe the exact
+// selected path before launch; the manager later confirms that launch's health.
+// A timeout bounds startup work without blocking Chromium's UI sequence.
+base::Version ProbeServerVersion(const ServerInstallation& installation) {
+  base::ScopedTempDir temporary_dir;
+  if (!temporary_dir.CreateUniqueTempDir()) {
+    return base::Version();
+  }
+  const base::FilePath output_path =
+      temporary_dir.GetPath().AppendASCII("version");
+  base::File output_file(output_path,
+                         base::File::FLAG_CREATE | base::File::FLAG_WRITE);
+#if BUILDFLAG(IS_WIN)
+  base::File null_file(
+      base::FilePath(FILE_PATH_LITERAL("NUL")),
+      base::File::FLAG_OPEN | base::File::FLAG_READ | base::File::FLAG_WRITE);
+#else
+  base::File null_file(
+      base::FilePath(FILE_PATH_LITERAL("/dev/null")),
+      base::File::FLAG_OPEN | base::File::FLAG_READ | base::File::FLAG_WRITE);
+#endif
+  if (!output_file.IsValid() || !null_file.IsValid()) {
+    return base::Version();
+  }
+
+  base::LaunchOptions options;
+#if BUILDFLAG(IS_WIN)
+  if (!SetHandleInformation(output_file.GetPlatformFile(), HANDLE_FLAG_INHERIT,
+                            HANDLE_FLAG_INHERIT) ||
+      !SetHandleInformation(null_file.GetPlatformFile(), HANDLE_FLAG_INHERIT,
+                            HANDLE_FLAG_INHERIT)) {
+    return base::Version();
+  }
+  options.start_hidden = true;
+  options.stdin_handle = null_file.GetPlatformFile();
+  options.stdout_handle = output_file.GetPlatformFile();
+  options.stderr_handle = null_file.GetPlatformFile();
+  options.handles_to_inherit = {output_file.GetPlatformFile(),
+                                null_file.GetPlatformFile()};
+#else
+  options.fds_to_remap = {{null_file.GetPlatformFile(), STDIN_FILENO},
+                          {output_file.GetPlatformFile(), STDOUT_FILENO},
+                          {null_file.GetPlatformFile(), STDERR_FILENO}};
+#endif
+  base::CommandLine command(installation.executable);
+  if (!installation.code.empty()) {
+    command.AppendSwitchPath(kServerCodeSwitch, installation.code);
+  }
+  command.AppendSwitch("version");
+  base::Process process = base::LaunchProcess(command, options);
+  int exit_code = -1;
+  if (!process.IsValid()) {
+    return base::Version();
+  }
+  if (!process.WaitForExitWithTimeout(kVersionProbeTimeout, &exit_code)) {
+    LOG(WARNING) << "sumo: Version probe timed out: " << installation.executable
+                 << " " << installation.code;
+#if BUILDFLAG(IS_WIN)
+    process.Terminate(-1, false);
+#else
+    kill(process.Pid(), SIGKILL);
+#endif
+    process.WaitForExitWithTimeout(base::Seconds(5), &exit_code);
+    return base::Version();
+  }
+  output_file.Close();
+  std::string output;
+  if (exit_code != 0 || !base::ReadFileToStringWithMaxSize(output_path, &output,
+                                                           kMaxVersionOutput)) {
+    return base::Version();
+  }
+  return base::Version(
+      std::string(base::TrimWhitespaceASCII(output, base::TRIM_ALL)));
+}
+
+}  // namespace
+
+ServerStateStoreImpl::ServerStateStoreImpl() = default;
+
+ServerStateStoreImpl::~ServerStateStoreImpl() = default;
+
+std::optional<server_utils::ServerState> ServerStateStoreImpl::Read() {
+  return server_utils::ReadStateFile();
+}
+
+bool ServerStateStoreImpl::Write(const server_utils::ServerState& state) {
+  return server_utils::WriteStateFile(state);
+}
+
+bool ServerStateStoreImpl::Delete() {
+  return server_utils::DeleteStateFile();
+}
+
+ServerVersionStore::ServerVersionStore(
+    const base::FilePath& execution_dir,
+    ServerInstallation bundled,
+    const ManagedServerDescriptor& descriptor)
+    : execution_dir_(descriptor.updater.state_dir.empty()
+                         ? execution_dir
+                         : execution_dir.Append(descriptor.updater.state_dir)),
+      binary_name_(descriptor.binary_name),
+      bundled_(std::move(bundled)),
+      task_runner_(base::ThreadPool::CreateSequencedTaskRunner(
+          {base::MayBlock(), base::WithBaseSyncPrimitives(),
+           base::TaskPriority::USER_BLOCKING,
+           base::TaskShutdownBehavior::BLOCK_SHUTDOWN})) {
+  CHECK(!execution_dir.empty());
+}
+
+ServerVersionStore::~ServerVersionStore() = default;
+
+void ServerVersionStore::Shutdown(base::OnceClosure callback) {
+  weak_factory_.InvalidateWeakPtrs();
+  task_runner_->PostTaskAndReply(FROM_HERE, base::DoNothing(),
+                                 std::move(callback));
+}
+
+void ServerVersionStore::Initialize(base::OnceClosure callback) {
+  struct Found {
+    ServerInstallation bundled;
+    base::Version runtime_version;
+    std::optional<ServerInstallation> ready;
+  };
+  task_runner_->PostTaskAndReplyWithResult(
+      FROM_HERE,
+      base::BindOnce(
+          [](base::FilePath execution_dir, base::FilePath binary_name,
+             base::FilePath pending_update,
+             ServerInstallation bundled) -> Found {
+            // What an interrupted download left.
+            base::DeletePathRecursively(pending_update);
+            bundled.version = ProbeServerVersion(bundled);
+            std::optional<ServerInstallation> ready =
+                FindReadyDownload(execution_dir, binary_name, bundled,
+                                  base::BindRepeating(&ProbeServerVersion));
+            return {bundled, ReadRuntimeVersion(bundled.resources), ready};
+          },
+          execution_dir_, binary_name_, GetPendingUpdateDir(), bundled_),
+      base::BindOnce(
+          [](base::WeakPtr<ServerVersionStore> store,
+             base::OnceClosure callback, Found found) {
+            if (!store) {
+              return;
+            }
+            store->bundled_ = std::move(found.bundled);
+            store->runtime_version_ = std::move(found.runtime_version);
+            store->ready_ = std::move(found.ready);
+            store->initialized_ = true;
+            std::move(callback).Run();
+          },
+          weak_factory_.GetWeakPtr(), std::move(callback)));
+}
+
+const ServerInstallation& ServerVersionStore::GetBestAvailable() const {
+  CHECK(initialized_);
+  const bool ready_rejected =
+      ready_ && rejected_.IsValid() && ready_->version == rejected_;
+  if (ready_ && !ready_rejected &&
+      (!bundled_.version.IsValid() || ready_->version > bundled_.version)) {
+    return *ready_;
+  }
+  return bundled_;
+}
+
+void ServerVersionStore::PrepareVersion(
+    const base::Version& version,
+    base::OnceCallback<void(bool)> callback) {
+  CHECK(initialized_);
+  CHECK(version.IsValid());
+  const ServerInstallation installation =
+      DownloadedCode(execution_dir_, bundled_, version);
+  task_runner_->PostTaskAndReplyWithResult(
+      FROM_HERE,
+      base::BindOnce(
+          [](base::FilePath execution_dir,
+             ServerInstallation installation) -> bool {
+            const base::Version actual = ProbeServerVersion(installation);
+            if (!actual.IsValid() || actual != installation.version) {
+              RemoveDownload(execution_dir, installation);
+              return false;
+            }
+            // Serialize publication with initialization and rejection.
+            return MarkReady(execution_dir, installation);
+          },
+          execution_dir_, installation),
+      base::BindOnce(
+          [](base::WeakPtr<ServerVersionStore> store,
+             ServerInstallation installation,
+             base::OnceCallback<void(bool)> callback, bool success) {
+            if (!store) {
+              return;
+            }
+            if (success) {
+              store->ready_ = std::move(installation);
+            }
+            std::move(callback).Run(success);
+          },
+          weak_factory_.GetWeakPtr(), installation, std::move(callback)));
+}
+
+void ServerVersionStore::RemoveInvalidDownload(
+    const ServerInstallation& download) {
+  if (!download.downloaded || !download.version.IsValid()) {
+    return;
+  }
+  if (ready_ && ready_->version == download.version &&
+      ready_->code == download.code) {
+    ready_.reset();
+  }
+  task_runner_->PostTask(
+      FROM_HERE, base::BindOnce(&RemoveDownload, execution_dir_, download));
+}
+
+void ServerVersionStore::RemoveSuperseded(const ServerInstallation& running) {
+  task_runner_->PostTask(
+      FROM_HERE, base::BindOnce(&RemoveSupersededDownloads, execution_dir_,
+                                running, ready_));
+}
+
+base::FilePath ServerVersionStore::GetVersionDir(
+    const base::Version& version) const {
+  return DownloadFolder(execution_dir_,
+                        DownloadedCode(execution_dir_, bundled_, version));
+}
+
+base::FilePath ServerVersionStore::GetPendingUpdateDir() const {
+  return execution_dir_.AppendASCII(sumo_server::kPendingUpdateDirectoryName);
+}
+
+}  // namespace sumo
