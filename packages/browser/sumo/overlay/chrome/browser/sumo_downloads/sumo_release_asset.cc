// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_downloads/sumo_release_asset.h"

#include <array>

#include "base/json/json_reader.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "url/url_constants.h"

namespace sumo_downloads {

namespace {

constexpr char kOwner[] = "amplifiedarchitect";
constexpr std::array<const char*, 3> kRepos = {"SumoBrowser", "SumoServe",
                                               "SumoAndroid"};
constexpr char kDigestPrefix[] = "sha256:";
constexpr size_t kSha256Size = 32;

// A tag or file name as our releases spell them; also keeps the API path clean.
bool IsPlainName(std::string_view name) {
  if (name.empty() || name == "." || name == "..") {
    return false;
  }
  for (char c : name) {
    if (!base::IsAsciiAlphaNumeric(c) && c != '.' && c != '_' && c != '-' &&
        c != '+') {
      return false;
    }
  }
  return true;
}

}  // namespace

std::optional<ReleaseAsset> ReleaseAssetForUrlChain(
    const std::vector<GURL>& url_chain) {
  if (url_chain.empty()) {
    return std::nullopt;
  }
  for (const GURL& url : url_chain) {
    if (!url.is_valid() || !url.SchemeIs(url::kHttpsScheme)) {
      return std::nullopt;
    }
  }
  const GURL& first = url_chain.front();
  if (first.host() != "github.com" || first.has_port() ||
      first.has_username() || first.has_password()) {
    return std::nullopt;
  }
  // "", owner, repo, "releases", "download", tag, file.
  const std::vector<std::string_view> parts = base::SplitStringPiece(
      first.path(), "/", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL);
  if (parts.size() != 7 || !parts[0].empty() ||
      !base::EqualsCaseInsensitiveASCII(parts[1], kOwner) ||
      parts[3] != "releases" || parts[4] != "download" ||
      !IsPlainName(parts[5]) || !IsPlainName(parts[6])) {
    return std::nullopt;
  }
  for (const char* repo : kRepos) {
    if (base::EqualsCaseInsensitiveASCII(parts[2], repo)) {
      return ReleaseAsset{repo, std::string(parts[5]), std::string(parts[6])};
    }
  }
  return std::nullopt;
}

GURL ReleaseApiUrl(const ReleaseAsset& asset) {
  return GURL(std::string("https://api.github.com/repos/") + kOwner + "/" +
              asset.repo + "/releases/tags/" + asset.tag);
}

bool PublishedDigestMatches(std::string_view release_json,
                            std::string_view file,
                            std::string_view sha256) {
  if (sha256.size() != kSha256Size) {
    return false;
  }
  std::optional<base::DictValue> release =
      base::JSONReader::ReadDict(release_json, base::JSON_PARSE_RFC);
  const base::ListValue* assets =
      release ? release->FindList("assets") : nullptr;
  if (!assets) {
    return false;
  }
  for (const base::Value& entry : *assets) {
    const base::DictValue* asset = entry.GetIfDict();
    const std::string* name = asset ? asset->FindString("name") : nullptr;
    if (!name || *name != file) {
      continue;
    }
    const std::string* digest = asset->FindString("digest");
    return digest && base::StartsWith(*digest, kDigestPrefix) &&
           base::EqualsCaseInsensitiveASCII(
               std::string_view(*digest).substr(sizeof(kDigestPrefix) - 1),
               base::HexEncode(sha256));
  }
  return false;
}

}  // namespace sumo_downloads
