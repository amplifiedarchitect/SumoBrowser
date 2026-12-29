diff --git a/chrome/browser/sumo/server/server_downloads.cc b/chrome/browser/sumo/server/server_downloads.cc
new file mode 100644
index 0000000000000000000000000000000000000000..134685398523493aefbe4462fe11330445a36b75
--- /dev/null
+++ b/chrome/browser/sumo/server/server_downloads.cc
@@ -0,0 +1,202 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/server/server_downloads.h"
+
+#include <string>
+#include <vector>
+
+#include "base/files/file_enumerator.h"
+#include "base/files/file_util.h"
+#include "base/files/important_file_writer.h"
+#include "base/logging.h"
+#include "base/strings/string_util.h"
+#include "build/build_config.h"
+#include "chrome/browser/sumo/server/sumo_server_constants.h"
+
+namespace sumo {
+
+namespace {
+
+constexpr size_t kMaxVersionFile = 4096;
+
+base::Version ReadVersionFile(const base::FilePath& file) {
+  std::string content;
+  if (!base::ReadFileToStringWithMaxSize(file, &content, kMaxVersionFile)) {
+    return base::Version();
+  }
+  return base::Version(
+      std::string(base::TrimWhitespaceASCII(content, base::TRIM_ALL)));
+}
+
+ServerInstallation DownloadedProgram(const base::FilePath& execution_dir,
+                                     const base::FilePath& binary_name,
+                                     const base::Version& version) {
+  ServerInstallation program;
+  program.version = version;
+  program.downloaded = true;
+  program.resources =
+      DownloadFolder(execution_dir, program).AppendASCII("resources");
+  program.executable = program.resources.AppendASCII("bin").Append(binary_name);
+#if BUILDFLAG(IS_WIN)
+  program.executable =
+      program.executable.AddExtension(FILE_PATH_LITERAL(".exe"));
+#endif
+  return program;
+}
+
+base::FilePath DownloadsRoot(const base::FilePath& execution_dir,
+                             bool programs) {
+  return execution_dir.AppendASCII(programs
+                                       ? sumo_server::kProgramsDirectoryName
+                                       : sumo_server::kCodeDirectoryName);
+}
+
+base::FilePath ReadyMarker(const base::FilePath& execution_dir, bool programs) {
+  return execution_dir.AppendASCII(programs ? sumo_server::kReadyProgramFileName
+                                            : sumo_server::kReadyCodeFileName);
+}
+
+}  // namespace
+
+ServerInstallation::ServerInstallation() = default;
+ServerInstallation::ServerInstallation(const ServerInstallation&) = default;
+ServerInstallation& ServerInstallation::operator=(const ServerInstallation&) =
+    default;
+ServerInstallation::ServerInstallation(ServerInstallation&&) = default;
+ServerInstallation& ServerInstallation::operator=(ServerInstallation&&) =
+    default;
+ServerInstallation::~ServerInstallation() = default;
+
+ServerInstallation DownloadedCode(const base::FilePath& execution_dir,
+                                  const ServerInstallation& bundled,
+                                  const base::Version& version) {
+  ServerInstallation download;
+  download.version = version;
+  download.downloaded = true;
+  download.executable = bundled.executable;
+  download.resources = DownloadsRoot(execution_dir, /*programs=*/false)
+                           .AppendASCII(version.GetString())
+                           .AppendASCII("resources");
+  download.code =
+      download.resources.AppendASCII(sumo_server::kPackedCodeFileName);
+  return download;
+}
+
+base::FilePath DownloadFolder(const base::FilePath& execution_dir,
+                              const ServerInstallation& download) {
+  return DownloadsRoot(execution_dir, download.IsDownloadedProgram())
+      .AppendASCII(download.version.GetString());
+}
+
+bool MarkReady(const base::FilePath& execution_dir,
+               const ServerInstallation& download) {
+  // An atomic marker write prevents partial versions across restarts.
+  return base::CreateDirectory(execution_dir) &&
+         base::ImportantFileWriter::WriteFileAtomically(
+             ReadyMarker(execution_dir, download.IsDownloadedProgram()),
+             download.version.GetString());
+}
+
+std::optional<ServerInstallation> FindReadyDownload(
+    const base::FilePath& execution_dir,
+    const base::FilePath& binary_name,
+    const ServerInstallation& bundled,
+    const ServerVersionProbe& probe) {
+  const base::Version code = ReadVersionFile(ReadyMarker(execution_dir, false));
+  const base::Version program =
+      ReadVersionFile(ReadyMarker(execution_dir, true));
+  std::vector<ServerInstallation> downloads;
+  if (code.IsValid()) {
+    downloads.push_back(DownloadedCode(execution_dir, bundled, code));
+  }
+  // At one version the code: it is the small one.
+  if (program.IsValid()) {
+    downloads.insert(
+        code.IsValid() && program <= code ? downloads.end() : downloads.begin(),
+        DownloadedProgram(execution_dir, binary_name, program));
+  }
+  for (const ServerInstallation& download : downloads) {
+    // A browser upgrade may supersede the download. Do not run an obsolete one
+    // just to discover a version we already know.
+    if (bundled.version.IsValid() && download.version <= bundled.version) {
+      continue;
+    }
+    // Only a missing file or a wrong version condemns it. A probe that times
+    // out or fails is common on a cold start, and deleting over it can strand
+    // the sidecar on a bundled server too old for the user's data. The launch's
+    // own strikes decide instead.
+    const base::Version actual = probe.Run(download);
+    if (!base::PathExists(download.IsDownloadedProgram() ? download.executable
+                                                         : download.code) ||
+        (actual.IsValid() && actual != download.version)) {
+      LOG(WARNING) << "sumo: Rejecting invalid ready server "
+                   << download.version.GetString();
+      RemoveDownload(execution_dir, download);
+      continue;
+    }
+    return download;
+  }
+  return std::nullopt;
+}
+
+void RemoveDownload(const base::FilePath& execution_dir,
+                    const ServerInstallation& download) {
+  const base::FilePath marker =
+      ReadyMarker(execution_dir, download.IsDownloadedProgram());
+  // A newer download may already have replaced this selection. Never erase its
+  // marker while cleaning up a failed older process.
+  const base::Version selected = ReadVersionFile(marker);
+  if (selected.IsValid() && selected == download.version) {
+    base::DeleteFile(marker);
+  }
+  base::DeletePathRecursively(DownloadFolder(execution_dir, download));
+}
+
+void RemoveSupersededDownloads(const base::FilePath& execution_dir,
+                               const ServerInstallation& running,
+                               const std::optional<ServerInstallation>& ready) {
+  if (!running.version.IsValid()) {
+    return;
+  }
+  for (const bool programs : {false, true}) {
+    const base::FilePath root = DownloadsRoot(execution_dir, programs);
+    const auto keep = [&](const base::Version& version) {
+      const base::FilePath folder = root.AppendASCII(version.GetString());
+      return version > running.version ||
+             (running.downloaded &&
+              folder == DownloadFolder(execution_dir, running)) ||
+             (ready && folder == DownloadFolder(execution_dir, *ready));
+    };
+    const base::FilePath marker = ReadyMarker(execution_dir, programs);
+    const base::Version selected = ReadVersionFile(marker);
+    if (!selected.IsValid() || !keep(selected)) {
+      base::DeleteFile(marker);
+    }
+    base::FileEnumerator folders(root, /*recursive=*/false,
+                                 base::FileEnumerator::DIRECTORIES);
+    for (base::FilePath folder = folders.Next(); !folder.empty();
+         folder = folders.Next()) {
+      const base::Version version(folder.BaseName().AsUTF8Unsafe());
+      if (!version.IsValid() || keep(version)) {
+        continue;
+      }
+      LOG(INFO) << "sumo: Removing the superseded download " << folder;
+      if (!base::DeletePathRecursively(folder)) {
+        // A program still in use on Windows: the next start removes it.
+        LOG(WARNING) << "sumo: Could not remove all of " << folder;
+      }
+    }
+    // Only an empty one goes.
+    if (base::IsDirectoryEmpty(root)) {
+      base::DeleteFile(root);
+    }
+  }
+}
+
+base::Version ReadRuntimeVersion(const base::FilePath& resources) {
+  return ReadVersionFile(
+      resources.AppendASCII(sumo_server::kRuntimeVersionFileName));
+}
+
+}  // namespace sumo
