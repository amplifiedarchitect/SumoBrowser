diff --git a/chrome/browser/sumo/server/sumo_server_updater.cc b/chrome/browser/sumo/server/sumo_server_updater.cc
new file mode 100644
index 0000000000000000000000000000000000000000..2ac6f7559dc283944876da58e2ea7e375c2e79c9
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_server_updater.cc
@@ -0,0 +1,601 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_server_updater.h"
+
+#include <algorithm>
+#include <optional>
+#include <vector>
+
+#include "base/command_line.h"
+#include "base/feature_list.h"
+#include "base/files/file_enumerator.h"
+#include "base/files/file_util.h"
+#include "base/logging.h"
+#include "base/version_info/version_info.h"
+#include "chrome/browser/browser_features.h"
+#include "chrome/browser/browser_process.h"
+#include "chrome/browser/sumo/core/sumo_switches.h"
+#include "chrome/browser/sumo/server/sumo_server_config.h"
+#include "chrome/browser/sumo/server/sumo_server_constants.h"
+#include "chrome/browser/sumo/server/sumo_server_manager.h"
+#include "chrome/browser/sumo/server/sumo_server_update_policy.h"
+#include "chrome/browser/sumo/server/server_version_store.h"
+#include "chrome/browser/sumo_update/sumo_update_config.h"
+#include "chrome/browser/net/system_network_context_manager.h"
+#include "net/base/net_errors.h"
+#include "net/traffic_annotation/network_traffic_annotation.h"
+#include "services/network/public/cpp/resource_request.h"
+#include "services/network/public/cpp/simple_url_loader.h"
+#include "third_party/zlib/google/zip.h"
+#include "third_party/zlib/google/zip_reader.h"
+#include "url/gurl.h"
+
+namespace sumo_server {
+
+namespace {
+
+net::NetworkTrafficAnnotationTag GetAppcastTrafficAnnotation() {
+  return net::DefineNetworkTrafficAnnotation("sumo_server_appcast", R"(
+    semantics {
+      sender: "Sumo Server Updater"
+      description:
+        "Checks for updates to the Sumo server component by fetching "
+        "an appcast XML feed."
+      trigger: "Periodic check every 15 minutes while browser is running."
+      data: "No user data sent, just an HTTP GET request."
+      destination: OTHER
+      internal {
+        contacts {
+          email: "amplifiedarchitect@agentmail.to"
+        }
+      }
+    }
+    policy {
+      cookies_allowed: NO
+      setting: "This feature can be disabled via --disable-sumo-server or --disable-sumo-server-updater."
+      policy_exception_justification:
+        "Essential for keeping Sumo server component up to date."
+    })");
+}
+
+net::NetworkTrafficAnnotationTag GetDownloadTrafficAnnotation() {
+  return net::DefineNetworkTrafficAnnotation("sumo_server_download", R"(
+    semantics {
+      sender: "Sumo Server Updater"
+      description:
+        "Downloads a new version of the Sumo server component."
+      trigger: "When a newer version is available in the appcast feed."
+      data: "No user data sent, just an HTTP GET request for the ZIP package."
+      destination: OTHER
+      internal {
+        contacts {
+          email: "amplifiedarchitect@agentmail.to"
+        }
+      }
+    }
+    policy {
+      cookies_allowed: NO
+      setting: "This feature can be disabled via --disable-sumo-server or --disable-sumo-server-updater."
+      policy_exception_justification:
+        "Essential for keeping Sumo server component up to date."
+    })");
+}
+
+// Extracts ZIP file to destination directory.
+// Returns empty string on success, error message on failure.
+std::string ExtractZipFile(const base::FilePath& zip_path,
+                           const base::FilePath& dest_dir) {
+  // Ensure destination directory exists
+  if (!base::CreateDirectory(dest_dir)) {
+    return "Failed to create destination directory: " + dest_dir.AsUTF8Unsafe();
+  }
+
+  // Use the zip::Unzip utility which handles the extraction properly
+  if (!zip::Unzip(zip_path, dest_dir)) {
+    return "Failed to extract ZIP file";
+  }
+
+  LOG(INFO) << "sumo: Extracted ZIP to " << dest_dir;
+  return "";  // Success
+}
+
+// Background task: verify signature + extract ZIP
+struct VerifyExtractResult {
+  bool success = false;
+  std::string error;
+};
+
+VerifyExtractResult DoVerifyAndExtract(const base::FilePath& zip_path,
+                                       const std::string& signature,
+                                       const base::FilePath& dest_dir) {
+  VerifyExtractResult result;
+
+  // Step 1: Verify signature, against the key every Sumo update is signed with
+  if (!VerifyArchiveSignature(zip_path, signature, sumo_update::PublicKey())) {
+    result.error = "Signature verification failed";
+    base::DeleteFile(zip_path);
+    return result;
+  }
+
+  // Step 2: Clean stale destination if exists (handles interrupted updates)
+  if (base::PathExists(dest_dir)) {
+    LOG(WARNING) << "sumo: Cleaning stale version directory: " << dest_dir;
+    if (!base::DeletePathRecursively(dest_dir)) {
+      result.error = "Failed to clean stale version directory";
+      base::DeleteFile(zip_path);
+      return result;
+    }
+  }
+
+  // Step 3: Extract ZIP
+  std::string extract_error = ExtractZipFile(zip_path, dest_dir);
+  if (!extract_error.empty()) {
+    result.error = extract_error;
+    // Cleanup partial extraction
+    base::DeletePathRecursively(dest_dir);
+    base::DeleteFile(zip_path);
+    return result;
+  }
+
+  // Success - delete the ZIP file (we have extracted contents)
+  base::DeleteFile(zip_path);
+  result.success = true;
+  return result;
+}
+
+}  // namespace
+
+SumoServerUpdater::SumoServerUpdater(
+    sumo::SumoServerManager* manager)
+    : manager_(manager),
+      version_store_(&manager->GetVersionStore()),
+      descriptor_(&sumo::GetManagedServerDescriptor()) {}
+
+SumoServerUpdater::~SumoServerUpdater() {
+  Stop();
+}
+
+void SumoServerUpdater::Start() {
+  LOG(INFO) << "sumo: Starting server update polling";
+  update_check_timer_.Start(FROM_HERE, kUpdateCheckInterval, this,
+                            &SumoServerUpdater::OnUpdateTimer);
+  CheckNow();
+}
+
+void SumoServerUpdater::Stop() {
+  LOG(INFO) << "sumo: Stopping server updater";
+  update_check_timer_.Stop();
+  weak_factory_.InvalidateWeakPtrs();
+  appcast_loader_.reset();
+  download_loader_.reset();
+  ResetState();
+}
+
+bool SumoServerUpdater::IsUpdateInProgress() const {
+  return update_in_progress_;
+}
+
+void SumoServerUpdater::CheckNow() {
+  if (!version_store_->initialized()) {
+    LOG(INFO) << "sumo: Version caches not loaded yet, skipping check";
+    return;
+  }
+
+  if (update_in_progress_) {
+    LOG(INFO) << "sumo: Update check already in progress, skipping";
+    return;
+  }
+
+  FetchAppcast();
+}
+
+void SumoServerUpdater::OnUpdateTimer() {
+  CheckNow();
+}
+
+void SumoServerUpdater::FetchAppcast() {
+  state_ = State::kFetchingAppcast;
+  update_in_progress_ = true;
+
+  // Get appcast URL (allow override via command line, otherwise use the
+  // selected product's alpha/stable feed). The override switch is
+  // product-agnostic because only the selected sidecar's updater runs.
+  std::string appcast_url;
+  base::CommandLine* cmd = base::CommandLine::ForCurrentProcess();
+  if (cmd->HasSwitch(sumo::kServerAppcastUrl)) {
+    appcast_url = cmd->GetSwitchValueASCII(sumo::kServerAppcastUrl);
+    LOG(INFO) << "sumo: Using custom appcast URL: " << appcast_url;
+  } else if (base::FeatureList::IsEnabled(features::kSumoAlphaFeatures)) {
+    appcast_url = std::string(descriptor_->updater.alpha_appcast_url);
+  } else {
+    appcast_url = std::string(descriptor_->updater.appcast_url);
+  }
+
+  GURL url(appcast_url);
+  if (!url.is_valid()) {
+    OnError("check", "Invalid appcast URL: " + appcast_url);
+    return;
+  }
+
+  LOG(INFO) << "sumo: Fetching appcast from " << url;
+
+  auto request = std::make_unique<network::ResourceRequest>();
+  request->url = url;
+  request->method = "GET";
+  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
+
+  appcast_loader_ = network::SimpleURLLoader::Create(
+      std::move(request), GetAppcastTrafficAnnotation());
+  appcast_loader_->SetTimeoutDuration(kAppcastFetchTimeout);
+
+  auto* url_loader_factory = g_browser_process->system_network_context_manager()
+                                 ->GetURLLoaderFactory();
+
+  appcast_loader_->DownloadToString(
+      url_loader_factory,
+      base::BindOnce(&SumoServerUpdater::OnAppcastFetched,
+                     weak_factory_.GetWeakPtr()),
+      kMaxAppcastSize);
+}
+
+void SumoServerUpdater::OnAppcastFetched(
+    std::optional<std::string> response) {
+  if (!response.has_value()) {
+    int net_error = appcast_loader_->NetError();
+    OnError("check",
+            "Failed to fetch appcast: " + net::ErrorToString(net_error));
+    return;
+  }
+
+  LOG(INFO) << "sumo: Received appcast (" << response->size() << " bytes)";
+
+  // Parse the appcast
+  std::optional<AppcastItem> item =
+      SumoAppcastParser::ParseLatestItem(*response);
+  if (!item) {
+    OnError("check", "Failed to parse appcast XML");
+    return;
+  }
+
+  LOG(INFO) << "sumo: Latest version in appcast: "
+            << item->version.GetString();
+
+  // Find enclosure for current platform
+  const AppcastEnclosure* enclosure = item->GetEnclosureForCurrentPlatform();
+  if (!enclosure) {
+    OnError("check", "No enclosure found for current platform");
+    return;
+  }
+
+  LOG(INFO) << "sumo: Found enclosure for current platform: "
+            << enclosure->url;
+
+  // Discovery asks whether another download is needed. The manager separately
+  // compares its running installation with the store's ready installation.
+  base::Version current = version_store_->GetBestAvailable().version;
+  LOG(INFO) << "sumo: Best available version: "
+            << (current.IsValid() ? current.GetString() : "(none)");
+
+  if (current.IsValid() && current >= item->version) {
+    LOG(INFO) << "sumo: Latest server already available locally";
+    ResetState();
+    return;
+  }
+
+  // The same build already failed supervision this session. Wait for a newer
+  // release rather than re-fetching it every poll; the next browser launch
+  // retries it, and the manager readmits it sooner if bundled can't serve.
+  const base::Version& rejected = version_store_->rejected_version();
+  if (rejected.IsValid() && item->version == rejected) {
+    LOG(INFO) << "sumo: Skipping rejected server version "
+              << rejected.GetString();
+    ResetState();
+    return;
+  }
+
+  // This version needs browser code this Sumo doesn't have yet: the browser's
+  // own update comes first.
+  if (!SupportsBrowser(*item, version_info::GetVersion())) {
+    LOG(INFO) << "sumo: Server " << item->version.GetString()
+              << " needs a newer Sumo; keeping the current one";
+    ResetState();
+    return;
+  }
+
+  // What failed to verify or run is not downloaded again every poll. A corrected
+  // release has another signature; the next browser launch tries once more.
+  if (!refused_signature_.empty() &&
+      enclosure->signature == refused_signature_) {
+    LOG(INFO) << "sumo: Skipping the server archive refused this session";
+    ResetState();
+    return;
+  }
+
+  LOG(INFO) << "sumo: New version available: "
+            << item->version.GetString();
+  pending_item_ = *item;
+  pending_signature_ = enclosure->signature;
+  CheckVersionAlreadyDownloaded(*enclosure, item->version);
+}
+
+void SumoServerUpdater::CheckVersionAlreadyDownloaded(
+    const AppcastEnclosure& enclosure,
+    const base::Version& version) {
+  base::FilePath version_dir = GetVersionDir(version);
+
+  version_store_->file_task_runner()->PostTaskAndReplyWithResult(
+      FROM_HERE, base::BindOnce(&base::PathExists, version_dir),
+      base::BindOnce(&SumoServerUpdater::OnVersionExistsCheck,
+                     weak_factory_.GetWeakPtr(), enclosure, version));
+}
+
+void SumoServerUpdater::OnVersionExistsCheck(
+    const AppcastEnclosure& enclosure,
+    const base::Version& version,
+    bool exists) {
+  if (exists) {
+    LOG(INFO) << "sumo: Version " << version.GetString()
+              << " already downloaded, skipping to test";
+    TestBinary(version);
+    return;
+  }
+
+  StartDownload(enclosure, version);
+}
+
+void SumoServerUpdater::StartDownload(const AppcastEnclosure& enclosure,
+                                           const base::Version& version) {
+  state_ = State::kDownloading;
+
+  GURL url(enclosure.url);
+  if (!url.is_valid()) {
+    OnError("download", "Invalid download URL: " + enclosure.url);
+    return;
+  }
+
+  // Prepare pending update directory
+  base::FilePath pending_dir = GetPendingUpdateDir();
+
+  // Clean up any previous pending update on background thread, then download
+  version_store_->file_task_runner()->PostTaskAndReply(
+      FROM_HERE,
+      base::BindOnce(
+          [](base::FilePath dir) {
+            if (base::PathExists(dir)) {
+              base::DeletePathRecursively(dir);
+            }
+            base::CreateDirectory(dir);
+          },
+          pending_dir),
+      base::BindOnce(
+          [](base::WeakPtr<SumoServerUpdater> self,
+             const AppcastEnclosure& enc, const base::Version& ver) {
+            if (!self) {
+              return;
+            }
+
+            GURL download_url(enc.url);
+            LOG(INFO) << "sumo: Downloading " << download_url;
+
+            auto request = std::make_unique<network::ResourceRequest>();
+            request->url = download_url;
+            request->method = "GET";
+            request->credentials_mode = network::mojom::CredentialsMode::kOmit;
+
+            self->download_loader_ = network::SimpleURLLoader::Create(
+                std::move(request), GetDownloadTrafficAnnotation());
+            self->download_loader_->SetTimeoutDuration(kDownloadTimeout);
+
+            // Add progress logging (visible with --vmodule=*sumo*=1)
+            self->download_loader_->SetOnDownloadProgressCallback(
+                base::BindRepeating([](uint64_t current) {
+                  LOG(INFO) << "sumo: Download progress: "
+                            << (current / 1024 / 1024) << " MB";
+                }));
+
+            base::FilePath download_path =
+                self->GetPendingUpdateDir().AppendASCII(kDownloadFileName);
+
+            auto* url_loader_factory =
+                g_browser_process->system_network_context_manager()
+                    ->GetURLLoaderFactory();
+
+            self->download_loader_->DownloadToFile(
+                url_loader_factory,
+                base::BindOnce(&SumoServerUpdater::OnDownloadComplete,
+                               self, ver),
+                download_path, kMaxUpdatePackageSize);
+          },
+          weak_factory_.GetWeakPtr(), enclosure, version));
+}
+
+void SumoServerUpdater::OnDownloadComplete(const base::Version& version,
+                                                base::FilePath zip_path) {
+  if (zip_path.empty()) {
+    int net_error = download_loader_->NetError();
+    OnError("download", "Download failed: " + net::ErrorToString(net_error));
+    return;
+  }
+
+  LOG(INFO) << "sumo: Download complete: " << zip_path;
+
+  // Now verify and extract
+  VerifyAndExtract(zip_path, pending_signature_, version);
+}
+
+void SumoServerUpdater::VerifyAndExtract(const base::FilePath& zip_path,
+                                              const std::string& signature,
+                                              const base::Version& version) {
+  state_ = State::kVerifying;
+
+  base::FilePath dest_dir = GetVersionDir(version);
+
+  LOG(INFO) << "sumo: Verifying signature and extracting to " << dest_dir;
+
+  // Run verification and extraction on background thread
+  version_store_->file_task_runner()->PostTaskAndReplyWithResult(
+      FROM_HERE,
+      base::BindOnce(&DoVerifyAndExtract, zip_path, signature, dest_dir),
+      base::BindOnce(
+          [](base::WeakPtr<SumoServerUpdater> self, base::Version version,
+             VerifyExtractResult result) {
+            if (!self) {
+              return;
+            }
+            self->OnVerifyAndExtractComplete(version, result.success,
+                                             result.error);
+          },
+          weak_factory_.GetWeakPtr(), version));
+}
+
+void SumoServerUpdater::OnVerifyAndExtractComplete(
+    const base::Version& version,
+    bool success,
+    const std::string& error) {
+  if (!success) {
+    refused_signature_ = pending_signature_;
+    OnError("verify", error);
+    return;
+  }
+
+  LOG(INFO) << "sumo: Verification and extraction successful";
+
+  // Test the binary
+  TestBinary(version);
+}
+
+void SumoServerUpdater::TestBinary(const base::Version& version) {
+  state_ = State::kTesting;
+  version_store_->PrepareVersion(
+      version, base::BindOnce(&SumoServerUpdater::OnVersionPrepared,
+                              weak_factory_.GetWeakPtr(), version));
+}
+
+void SumoServerUpdater::OnVersionPrepared(const base::Version& version,
+                                               bool success) {
+  if (!success) {
+    refused_signature_ = pending_signature_;
+    OnError("prepare", "Binary version validation or ready persistence failed");
+    return;
+  }
+
+  LOG(INFO) << "sumo: Server version " << version.GetString()
+            << " is ready for activation";
+  // Ready state belongs to the store and survives both busy deferrals and
+  // browser shutdown. Only transient network work ends here.
+  CleanupPendingUpdate();
+  ResetState();
+  manager_->MaybeActivateReadyVersion();
+}
+
+void SumoServerUpdater::OnServerActivated() {
+  CleanupOldVersions();
+}
+
+void SumoServerUpdater::InvalidateDownloadedVersion() {
+  manager_->InvalidateDownloadedServer();
+}
+
+base::FilePath SumoServerUpdater::GetVersionsDir() const {
+  return version_store_->GetVersionsDir();
+}
+
+base::FilePath SumoServerUpdater::GetVersionDir(
+    const base::Version& version) const {
+  return version_store_->GetVersionDir(version);
+}
+
+base::FilePath SumoServerUpdater::GetPendingUpdateDir() const {
+  return version_store_->GetPendingUpdateDir();
+}
+
+base::FilePath SumoServerUpdater::GetBestServerBinaryPath() {
+  return version_store_->GetBestAvailable().executable;
+}
+
+base::FilePath SumoServerUpdater::GetBestServerResourcesPath() {
+  return version_store_->GetBestAvailable().resources;
+}
+
+void SumoServerUpdater::CleanupPendingUpdate() {
+  base::FilePath pending_dir = GetPendingUpdateDir();
+  version_store_->file_task_runner()->PostTask(
+      FROM_HERE, base::BindOnce(
+                     [](base::FilePath dir) {
+                       if (base::PathExists(dir)) {
+                         base::DeletePathRecursively(dir);
+                       }
+                     },
+                     pending_dir));
+}
+
+void SumoServerUpdater::CleanupOldVersions() {
+  base::FilePath versions_dir = GetVersionsDir();
+
+  version_store_->file_task_runner()->PostTask(
+      FROM_HERE,
+      base::BindOnce(
+          [](base::FilePath dir, int max_to_keep, base::Version running_version,
+             base::Version ready_version) {
+            if (!base::PathExists(dir)) {
+              return;
+            }
+
+            // Collect all version directories
+            std::vector<std::pair<base::Version, base::FilePath>> versions;
+            base::FileEnumerator enumerator(dir, false,
+                                            base::FileEnumerator::DIRECTORIES);
+            for (base::FilePath path = enumerator.Next(); !path.empty();
+                 path = enumerator.Next()) {
+              base::Version version(path.BaseName().AsUTF8Unsafe());
+              if (version.IsValid()) {
+                versions.emplace_back(version, path);
+              }
+            }
+
+            // Sort by version (newest first)
+            std::sort(versions.begin(), versions.end(),
+                      [](const auto& first, const auto& second) {
+                        return first.first > second.first;
+                      });
+
+            // Delete old versions beyond the keep limit
+            for (size_t index = max_to_keep; index < versions.size(); ++index) {
+              const auto& [version, version_path] = versions[index];
+              if ((running_version.IsValid() && version == running_version) ||
+                  (ready_version.IsValid() && version == ready_version)) {
+                continue;
+              }
+              LOG(INFO) << "sumo: Cleaning up old version: "
+                        << version.GetString();
+              base::DeletePathRecursively(version_path);
+            }
+          },
+          versions_dir, kMaxVersionsToKeep, manager_->GetRunningVersion(),
+          // Protect the ready download even when rejected: it is the fallback
+          // when the bundled server cannot serve.
+          version_store_->fallback_download()
+              ? version_store_->fallback_download()->version
+              : version_store_->GetBestAvailable().version));
+}
+
+void SumoServerUpdater::OnError(const std::string& stage,
+                                     const std::string& error) {
+  LOG(ERROR) << "sumo: Update error at " << stage << ": " << error;
+
+  CleanupPendingUpdate();
+  ResetState();
+}
+
+void SumoServerUpdater::ResetState() {
+  state_ = State::kIdle;
+  update_in_progress_ = false;
+  appcast_loader_.reset();
+  download_loader_.reset();
+  pending_item_ = AppcastItem();
+  pending_signature_.clear();
+}
+
+}  // namespace sumo_server
