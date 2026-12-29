diff --git a/chrome/browser/sumo/server/sumo_server_updater.h b/chrome/browser/sumo/server/sumo_server_updater.h
new file mode 100644
index 0000000000000000000000000000000000000000..bd28f860afa472f54c7e95af7484146c4db5d1f1
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_updater.h
@@ -0,0 +1,141 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UPDATER_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UPDATER_H_
+
+#include <memory>
+#include <optional>
+#include <string>
+
+#include "base/files/file_path.h"
+#include "base/memory/raw_ptr.h"
+#include "base/memory/weak_ptr.h"
+#include "base/timer/timer.h"
+#include "base/version.h"
+#include "chrome/browser/sumo/server/server_updater.h"
+#include "chrome/browser/sumo/server/sumo_appcast_parser.h"
+
+namespace network {
+class SimpleURLLoader;
+}
+
+namespace sumo {
+class SumoServerManager;
+class ServerVersionStore;
+struct ManagedServerDescriptor;
+}  // namespace sumo
+
+namespace sumo_server {
+
+// Manages automatic updates for the selected Sumo sidecar server.
+//
+// Update flow:
+// 1. Fetch the descriptor-selected appcast XML from CDN.
+// 2. Parse and find the server's code. It holds no runtime: the installed
+//    program's runs it, and an update that needs a newer one waits for the
+//    browser update that brings it.
+// 3. Download ZIP if a newer version is available.
+// 4. Verify Ed25519 signature.
+// 5. Extract to the data folder's code/{version}/ directory.
+// 6. Ask the version store to validate and persist a ready installation.
+// 7. Notify the manager, which owns readiness, activation retries, and health.
+class SumoServerUpdater : public sumo::ServerUpdater {
+ public:
+  explicit SumoServerUpdater(sumo::SumoServerManager* manager);
+  ~SumoServerUpdater() override;
+
+  SumoServerUpdater(const SumoServerUpdater&) = delete;
+  SumoServerUpdater& operator=(const SumoServerUpdater&) = delete;
+
+  // ServerUpdater implementation:
+  void Start() override;
+  void Stop() override;
+  bool IsUpdateInProgress() const override;
+  base::FilePath GetBestServerBinaryPath() override;
+  base::FilePath GetBestServerResourcesPath() override;
+  void InvalidateDownloadedVersion() override;
+
+  // Forces an immediate update check (not part of interface).
+  void CheckNow();
+
+ private:
+  enum class State {
+    kIdle,
+    kFetchingAppcast,
+    kDownloading,
+    kVerifying,
+    kExtracting,
+    kTesting,
+  };
+
+  void OnUpdateTimer();
+
+  // Appcast flow
+  void FetchAppcast();
+  void OnAppcastFetched(std::optional<std::string> response);
+
+  // Download flow
+  void CheckVersionAlreadyDownloaded(const AppcastEnclosure& enclosure,
+                                     const base::Version& version);
+  void OnVersionExistsCheck(const AppcastEnclosure& enclosure,
+                            const base::Version& version,
+                            bool exists);
+  void StartDownload(const AppcastEnclosure& enclosure,
+                     const base::Version& version);
+  void OnDownloadComplete(const base::Version& version,
+                          base::FilePath zip_path);
+
+  // Verification flow (runs on background thread)
+  void VerifyAndExtract(const base::FilePath& zip_path,
+                        const std::string& signature,
+                        const base::Version& version);
+  void OnVerifyAndExtractComplete(const base::Version& version,
+                                  bool success,
+                                  const std::string& error);
+
+  // Local preparation delegates probing and persistence to the version store.
+  void TestBinary(const base::Version& version);
+  void OnVersionPrepared(const base::Version& version, bool success);
+
+  // Path helpers
+  base::FilePath GetVersionDir(const base::Version& version) const;
+  base::FilePath GetPendingUpdateDir() const;
+
+  // Cleanup
+  void CleanupPendingUpdate();
+
+  // Error handling
+  void OnError(const std::string& stage, const std::string& error);
+  void ResetState();
+
+  raw_ptr<sumo::SumoServerManager> manager_;
+  // Manager-owned; polling stops before the local catalog is destroyed.
+  raw_ptr<sumo::ServerVersionStore> version_store_;
+
+  // Selected sidecar's OTA contract (appcast feeds, state dir, binary name,
+  // readiness path). Points at a process-lifetime static descriptor.
+  raw_ptr<const sumo::ManagedServerDescriptor> descriptor_;
+
+  base::RepeatingTimer update_check_timer_;
+
+  State state_ = State::kIdle;
+  bool update_in_progress_ = false;
+
+  // Keep loaders alive during async operations
+  std::unique_ptr<network::SimpleURLLoader> appcast_loader_;
+  std::unique_ptr<network::SimpleURLLoader> download_loader_;
+
+  // Pending update info
+  AppcastItem pending_item_;
+  std::string pending_signature_;
+  // The signature of the last archive that failed to verify or run.
+  std::string refused_signature_;
+
+  base::WeakPtrFactory<SumoServerUpdater> weak_factory_{this};
+};
+
+}  // namespace sumo_server
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_SERVER_UPDATER_H_
