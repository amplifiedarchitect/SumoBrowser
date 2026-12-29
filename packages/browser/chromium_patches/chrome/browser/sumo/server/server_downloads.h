diff --git a/chrome/browser/sumo/server/server_downloads.h b/chrome/browser/sumo/server/server_downloads.h
new file mode 100644
index 0000000000000000000000000000000000000000..8e6d3861282821d0b93dc49d20b03c69b1566f59
--- /dev/null
+++ b/chrome/browser/sumo/server/server_downloads.h
@@ -0,0 +1,86 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SERVER_DOWNLOADS_H_
+#define CHROME_BROWSER_SUMO_SERVER_SERVER_DOWNLOADS_H_
+
+#include <optional>
+
+#include "base/files/file_path.h"
+#include "base/functional/callback.h"
+#include "base/version.h"
+
+// The server's downloads in a data folder, apart from the version store so the
+// rules are tested in a small binary (sumo_ports_unittests). All of it blocks.
+//
+// The installed program holds the runtime and is on the disk once. A download
+// is Sumo's own code alone, a few MB, which that program runs:
+//   .sumo/code/<version>/resources/server.code.gz, named by .sumo/code_version
+// A Sumo before release 11 downloaded whole programs, runtime included:
+//   .sumo/versions/<version>/resources/bin/, named by .sumo/current_version
+// One of those still runs while nothing newer is here, and is then removed.
+namespace sumo {
+
+// A launch selection keeps a probed version, executable, and resources
+// together. The manager copies it before launching; later downloads cannot
+// change the identity of an in-flight launch or an already-running process.
+struct ServerInstallation {
+  ServerInstallation();
+  ServerInstallation(const ServerInstallation&);
+  ServerInstallation& operator=(const ServerInstallation&);
+  ServerInstallation(ServerInstallation&&);
+  ServerInstallation& operator=(ServerInstallation&&);
+  ~ServerInstallation();
+
+  // A whole program an older Sumo downloaded.
+  bool IsDownloadedProgram() const { return downloaded && code.empty(); }
+
+  base::Version version;
+  base::FilePath executable;
+  // The packed code `executable` runs instead of its own. Empty: its own.
+  base::FilePath code;
+  base::FilePath resources;
+  bool downloaded = false;
+};
+
+// Answers which version an installation really is; invalid when it can't tell.
+using ServerVersionProbe =
+    base::RepeatingCallback<base::Version(const ServerInstallation&)>;
+
+// The download of `version`, run by the installed program `bundled`.
+ServerInstallation DownloadedCode(const base::FilePath& execution_dir,
+                                  const ServerInstallation& bundled,
+                                  const base::Version& version);
+
+// The folder a download is unpacked into.
+base::FilePath DownloadFolder(const base::FilePath& execution_dir,
+                              const ServerInstallation& download);
+
+// Names a checked download as the one to run from now on.
+bool MarkReady(const base::FilePath& execution_dir,
+               const ServerInstallation& download);
+
+// The newest download that is newer than `bundled`, if there is one. One that
+// is not what its folder says is removed.
+std::optional<ServerInstallation> FindReadyDownload(
+    const base::FilePath& execution_dir,
+    const base::FilePath& binary_name,
+    const ServerInstallation& bundled,
+    const ServerVersionProbe& probe);
+
+void RemoveDownload(const base::FilePath& execution_dir,
+                    const ServerInstallation& download);
+
+// Once `running` answers, removes every older download. `ready` stays, even one
+// refused this session: it may be the only code that can open the user's data.
+// So does a newer one, which may just have been unpacked.
+void RemoveSupersededDownloads(const base::FilePath& execution_dir,
+                               const ServerInstallation& running,
+                               const std::optional<ServerInstallation>& ready);
+
+// The version of the runtime in the installed program; invalid when unknown.
+base::Version ReadRuntimeVersion(const base::FilePath& resources);
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SERVER_DOWNLOADS_H_
