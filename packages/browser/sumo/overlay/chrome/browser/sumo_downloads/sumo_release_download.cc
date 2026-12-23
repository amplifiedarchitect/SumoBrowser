// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_downloads/sumo_release_download.h"

#include <memory>
#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/sumo_downloads/sumo_release_asset.h"
#include "components/download/public/common/download_item.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/download_item_utils.h"
#include "content/public/browser/storage_partition.h"
#include "net/http/http_request_headers.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"

namespace sumo_downloads {

namespace {

constexpr size_t kMaxReleaseJson = 1024 * 1024;

constexpr net::NetworkTrafficAnnotationTag kTrafficAnnotation =
    net::DefineNetworkTrafficAnnotation("sumo_release_download_check", R"(
      semantics {
        sender: "Sumo download check"
        description:
          "Reads the SHA-256 that one of Amplified Architect's GitHub "
          "releases publishes for a file the user downloaded from it, so the "
          "file can be verified while Safe Browsing is off."
        trigger:
          "The user downloads a file from one of Amplified Architect's "
          "release links."
        data: "None: a plain GET of the public release's description."
        destination: OTHER
        destination_other: "The GitHub API (api.github.com)."
        user_data { type: NONE }
        last_reviewed: "2026-12-22"
      }
      policy {
        cookies_allowed: NO
        setting: "Runs only while Safe Browsing is off."
        policy_exception_justification: "Not implemented."
      })");

void OnRelease(std::unique_ptr<network::SimpleURLLoader> loader,
               std::string file,
               std::string sha256,
               base::OnceCallback<void(bool)> done,
               std::optional<std::string> body) {
  const bool verified = body && PublishedDigestMatches(*body, file, sha256);
  if (verified) {
    VLOG(1) << "sumo_downloads: " << file << " matches its release's SHA-256";
  } else {
    LOG(WARNING) << "sumo_downloads: " << file
                 << " not verified against its release (net error "
                 << loader->NetError() << ")";
  }
  std::move(done).Run(verified);
}

}  // namespace

bool StartReleaseDownloadCheck(download::DownloadItem* item,
                               base::OnceCallback<void(bool verified)> done) {
  std::optional<ReleaseAsset> asset =
      ReleaseAssetForUrlChain(item->GetUrlChain());
  if (!asset) {
    return false;
  }
  content::BrowserContext* context =
      content::DownloadItemUtils::GetBrowserContext(item);
  if (!context) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(std::move(done), false));
    return true;
  }
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = ReleaseApiUrl(*asset);
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->headers.SetHeader(net::HttpRequestHeaders::kAccept,
                             "application/vnd.github+json");
  std::unique_ptr<network::SimpleURLLoader> loader =
      network::SimpleURLLoader::Create(std::move(request), kTrafficAnnotation);
  loader->SetTimeoutDuration(base::Seconds(20));
  network::SimpleURLLoader* raw = loader.get();
  raw->DownloadToString(
      context->GetDefaultStoragePartition()
          ->GetURLLoaderFactoryForBrowserProcess()
          .get(),
      base::BindOnce(&OnRelease, std::move(loader), asset->file,
                     item->GetHash(), std::move(done)),
      kMaxReleaseJson);
  return true;
}

}  // namespace sumo_downloads
