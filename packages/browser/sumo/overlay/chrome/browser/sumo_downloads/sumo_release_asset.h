// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_DOWNLOADS_SUMO_RELEASE_ASSET_H_
#define CHROME_BROWSER_SUMO_DOWNLOADS_SUMO_RELEASE_ASSET_H_

#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "url/gurl.h"

// Trust for files from Amplified Architect's own releases while Safe Browsing
// is off: the file is trusted, not the host. A download qualifies when its
// first URL is one of our release links, and is safe when its SHA-256 equals
// the one the release publishes for that file.
namespace sumo_downloads {

// One file of one of our releases:
// https://github.com/amplifiedarchitect/<repo>/releases/download/<tag>/<file>.
struct ReleaseAsset {
  std::string repo;  // The repository's own spelling, e.g. "SumoServe".
  std::string tag;
  std::string file;
};

// The release file a download started from; nullopt when its first URL is not
// one of our release links or any URL in the chain is not https.
std::optional<ReleaseAsset> ReleaseAssetForUrlChain(
    const std::vector<GURL>& url_chain);

// The GitHub API address of the release that holds `asset`.
GURL ReleaseApiUrl(const ReleaseAsset& asset);

// True when `release_json` (a GitHub API release) publishes a SHA-256 for the
// asset named `file` and it equals `sha256` (the file's raw 32-byte hash).
bool PublishedDigestMatches(std::string_view release_json,
                            std::string_view file,
                            std::string_view sha256);

}  // namespace sumo_downloads

#endif  // CHROME_BROWSER_SUMO_DOWNLOADS_SUMO_RELEASE_ASSET_H_
