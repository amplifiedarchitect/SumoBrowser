// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_downloads/sumo_release_asset.h"

#include <string>
#include <vector>

#include "base/strings/string_number_conversions.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace sumo_downloads {
namespace {

constexpr char kServeLink[] =
    "https://github.com/amplifiedarchitect/SumoServe/releases/download/v0.1.0/"
    "SumoServe-Setup-0.1.0.exe";
constexpr char kAssetHost[] =
    "https://release-assets.githubusercontent.com/github-production-release-"
    "asset/1506388396/ce2ce693?response-content-disposition=attachment";
// SumoServe-Setup-0.1.0.exe as its release publishes it.
constexpr char kServeDigest[] =
    "338b31e56dfa1e58becfb86bc5291a907cb45ae2aab85b85bf9db0668336570a";

std::string Raw(const std::string& hex) {
  std::string raw;
  EXPECT_TRUE(base::HexStringToString(hex, &raw));
  return raw;
}

std::string Release(const std::string& name, const std::string& digest) {
  return R"({"tag_name":"v0.1.0","assets":[{"name":"Other.exe","digest":"sha256:)" +
         std::string(64, '0') + R"("},{"name":")" + name +
         R"(","digest":")" + digest + R"("}]})";
}

std::optional<ReleaseAsset> ForChain(const std::vector<std::string>& urls) {
  std::vector<GURL> chain;
  for (const std::string& url : urls) {
    chain.emplace_back(url);
  }
  return ReleaseAssetForUrlChain(chain);
}

TEST(SumoReleaseAssetTest, OurReleaseLinkThroughGithubsAssetHost) {
  std::optional<ReleaseAsset> asset = ForChain({kServeLink, kAssetHost});
  ASSERT_TRUE(asset);
  EXPECT_EQ("SumoServe", asset->repo);
  EXPECT_EQ("v0.1.0", asset->tag);
  EXPECT_EQ("SumoServe-Setup-0.1.0.exe", asset->file);
  EXPECT_EQ(GURL("https://api.github.com/repos/amplifiedarchitect/SumoServe/"
                 "releases/tags/v0.1.0"),
            ReleaseApiUrl(*asset));
}

TEST(SumoReleaseAssetTest, EveryProductAndAnyCaseOfTheName) {
  EXPECT_EQ("SumoBrowser",
            ForChain({"https://github.com/AmplifiedArchitect/sumobrowser/"
                      "releases/download/v160.0.8195.35.7/"
                      "Sumo-Setup-160.7.8195.35.exe"})
                ->repo);
  EXPECT_EQ("SumoAndroid",
            ForChain({"https://github.com/amplifiedarchitect/SumoAndroid/"
                      "releases/download/v1.103.1/"
                      "Sumo-android-1.103.1-arm64.apk"})
                ->repo);
}

TEST(SumoReleaseAssetTest, AnyOtherStartIsNotOurs) {
  const char* const kNotOurs[] = {
      // Someone else's release, a look-alike owner, a repo we don't list.
      "https://github.com/someone/SumoServe/releases/download/v0.1.0/a.exe",
      "https://github.com/amplifiedarchitect-x/SumoServe/releases/download/"
      "v0.1.0/a.exe",
      "https://github.com/amplifiedarchitect/SumoComponents/releases/download/"
      "v1/a.zip",
      // Another host, port, login, scheme or path shape.
      "https://github.com.evil.example/amplifiedarchitect/SumoServe/releases/"
      "download/v0.1.0/a.exe",
      "https://gist.github.com/amplifiedarchitect/SumoServe/releases/download/"
      "v0.1.0/a.exe",
      "https://github.com:8443/amplifiedarchitect/SumoServe/releases/download/"
      "v0.1.0/a.exe",
      "https://x@github.com/amplifiedarchitect/SumoServe/releases/download/"
      "v0.1.0/a.exe",
      "http://github.com/amplifiedarchitect/SumoServe/releases/download/v0.1.0/"
      "a.exe",
      "https://github.com/amplifiedarchitect/SumoServe/releases/latest/"
      "download/a.exe",
      "https://github.com/amplifiedarchitect/SumoServe/releases/download/"
      "v0.1.0/sub/a.exe",
      "https://github.com/amplifiedarchitect/SumoServe/releases/download/"
      "v0.1.0/a%20b.exe",
      "https://github.com/amplifiedarchitect/SumoServe/blob/main/a.exe",
  };
  for (const char* url : kNotOurs) {
    EXPECT_FALSE(ForChain({url})) << url;
  }
  // GitHub's asset host serves everyone's files: a download that starts there
  // is not ours.
  EXPECT_FALSE(ForChain({kAssetHost}));
  // Every hop must be https.
  EXPECT_FALSE(ForChain({kServeLink, "http://release-assets.example/a.exe"}));
  EXPECT_FALSE(ReleaseAssetForUrlChain({}));
}

TEST(SumoReleaseAssetTest, TheFileItsReleasePublishesIsVerified) {
  const std::string sha256 = Raw(kServeDigest);
  EXPECT_TRUE(PublishedDigestMatches(
      Release("SumoServe-Setup-0.1.0.exe", std::string("sha256:") + kServeDigest),
      "SumoServe-Setup-0.1.0.exe", sha256));
  EXPECT_TRUE(PublishedDigestMatches(
      Release("SumoServe-Setup-0.1.0.exe",
              "sha256:" + base::HexEncode(sha256)),  // Upper case.
      "SumoServe-Setup-0.1.0.exe", sha256));
}

TEST(SumoReleaseAssetTest, AChangedFileFromTheSameLinkIsNotVerified) {
  std::string changed = Raw(kServeDigest);
  changed[0] ^= 1;
  EXPECT_FALSE(PublishedDigestMatches(
      Release("SumoServe-Setup-0.1.0.exe", std::string("sha256:") + kServeDigest),
      "SumoServe-Setup-0.1.0.exe", changed));
}

TEST(SumoReleaseAssetTest, NoPublishedDigestIsNotVerified) {
  const std::string sha256 = Raw(kServeDigest);
  const std::string digest = std::string("sha256:") + kServeDigest;
  const std::string file = "SumoServe-Setup-0.1.0.exe";
  // Published for another name only.
  EXPECT_FALSE(PublishedDigestMatches(Release("Other-Setup.exe", digest), file,
                                      sha256));
  // Another algorithm, no digest, not JSON, a hash of the wrong size.
  EXPECT_FALSE(PublishedDigestMatches(
      Release(file, std::string("sha512:") + kServeDigest), file, sha256));
  EXPECT_FALSE(PublishedDigestMatches(
      R"({"assets":[{"name":"SumoServe-Setup-0.1.0.exe"}]})", file, sha256));
  EXPECT_FALSE(PublishedDigestMatches("Not Found", file, sha256));
  EXPECT_FALSE(PublishedDigestMatches(Release(file, digest), file,
                                      sha256.substr(1)));
}

}  // namespace
}  // namespace sumo_downloads
