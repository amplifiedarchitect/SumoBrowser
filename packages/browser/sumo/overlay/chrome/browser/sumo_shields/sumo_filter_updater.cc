// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/sumo_filter_updater.h"

#include <algorithm>
#include <utility>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/path_service.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/sumo/core/sumo_switches.h"
#include "chrome/browser/sumo_update/sumo_update_config.h"
#include "chrome/common/chrome_paths.h"
#include "crypto/sha2.h"
#include "net/base/load_flags.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "third_party/boringssl/src/include/openssl/curve25519.h"
#include "third_party/zlib/google/compression_utils.h"
#include "url/gurl.h"

namespace sumo_shields {

namespace {

constexpr base::TimeDelta kFirstCheckDelay = base::Minutes(1);
constexpr base::TimeDelta kCheckInterval = base::Days(1);
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
constexpr size_t kMaxManifestSize = 64 * 1024;
constexpr size_t kMaxSignatureSize = 1024;

// The lists' folder: Sumo's, or a test folder (--sumo-filters-url, the update test,
// ending in '/'). The manifest is still checked against Sumo's key.
GURL FiltersBaseUrl() {
  const base::CommandLine* command_line = base::CommandLine::ForCurrentProcess();
  if (command_line->HasSwitch(sumo::kFiltersUrl)) {
    GURL url(command_line->GetSwitchValueASCII(sumo::kFiltersUrl));
    if (url.is_valid() && base::EndsWith(url.path(), "/")) {
      return url;
    }
    LOG(WARNING) << "Sumo Shields: ignoring --sumo-filters-url without a final '/'";
  }
  return GURL(sumo_update::kFiltersBaseUrl);
}
#endif
constexpr size_t kMaxListSize = 32 * 1024 * 1024;

constexpr net::NetworkTrafficAnnotationTag kTrafficAnnotation =
    net::DefineNetworkTrafficAnnotation("sumo_filter_updater", R"(
      semantics {
        sender: "Sumo Shields filter-list updater"
        description:
          "Downloads the ad and tracker filter lists Sumo Shields blocks "
          "with, so the lists bundled with the browser stay current."
        trigger: "A minute after the browser starts, then once a day."
        data: "None: a plain GET of public files."
        destination: OTHER
        destination_other:
          "Amplified Architect's update server, which sends each list's "
          "download to Sumo's files on GitHub."
        user_data { type: NONE }
        last_reviewed: "2026-12-05"
      }
      policy {
        cookies_allowed: NO
        setting:
          "On only in Sumo's official build; a build from the source never "
          "runs it."
        policy_exception_justification: "Not implemented."
      })");

bool IsKnownList(std::string_view name) {
  return std::ranges::any_of(SumoFilterUpdater::kListNames,
                             [&](const char* known) { return name == known; });
}

// Blocking: the version of the verified set on disk, or "" when there is none.
std::string ReadStoredVersion(base::FilePath dir) {
  std::string json;
  if (dir.empty() ||
      !base::ReadFileToString(dir.AppendASCII("manifest.json"), &json)) {
    return std::string();
  }
  std::optional<base::DictValue> manifest =
      base::JSONReader::ReadDict(json, base::JSON_PARSE_RFC);
  const std::string* version =
      manifest ? manifest->FindString("version") : nullptr;
  return version ? *version : std::string();
}

}  // namespace

// static
SumoFilterUpdater* SumoFilterUpdater::GetInstance() {
  static base::NoDestructor<SumoFilterUpdater> instance;
  return instance.get();
}

// static
base::FilePath SumoFilterUpdater::FiltersDir() {
  base::FilePath user_data;
  if (!base::PathService::Get(chrome::DIR_USER_DATA, &user_data)) {
    return base::FilePath();
  }
  return user_data.AppendASCII("SumoShields").AppendASCII("filters");
}

// static
bool SumoFilterUpdater::VerifySignature(std::string_view manifest,
                                        std::string_view signature_b64,
                                        std::string_view public_key_b64) {
  std::optional<std::vector<uint8_t>> signature =
      base::Base64Decode(signature_b64);
  std::optional<std::vector<uint8_t>> key = base::Base64Decode(public_key_b64);
  if (!signature || signature->size() != 64 || !key || key->size() != 32) {
    return false;
  }
  return ED25519_verify(reinterpret_cast<const uint8_t*>(manifest.data()),
                        manifest.size(), signature->data(), key->data()) == 1;
}

// Blocking: writes the new set next to `dir`, then swaps it in, so an engine
// never reads a half-written set.
// static
bool SumoFilterUpdater::InstallLists(base::FilePath dir,
                                     std::string manifest,
                                     std::vector<ListEntry> lists,
                                     std::vector<std::string> bodies) {
  if (dir.empty()) {
    return false;
  }
  const base::FilePath staging = dir.AddExtensionASCII("new");
  const base::FilePath old = dir.AddExtensionASCII("old");
  base::DeletePathRecursively(staging);
  if (!base::CreateDirectory(staging)) {
    return false;
  }
  for (size_t i = 0; i < lists.size(); ++i) {
    std::string list;
    if (compression::GetUncompressedSize(base::span(bodies[i])) !=
            lists[i].unpacked_size ||
        !compression::GzipUncompress(base::span(bodies[i]), &list) ||
        !base::WriteFile(staging.AppendASCII(lists[i].name), list)) {
      return false;
    }
  }
  // The manifest goes last: its presence marks a complete set.
  if (!base::WriteFile(staging.AppendASCII("manifest.json"), manifest)) {
    return false;
  }
  base::DeletePathRecursively(old);
  if (base::PathExists(dir) && !base::Move(dir, old)) {
    return false;
  }
  if (!base::Move(staging, dir)) {
    base::Move(old, dir);
    return false;
  }
  base::DeletePathRecursively(old);
  return true;
}

SumoFilterUpdater::SumoFilterUpdater() = default;
SumoFilterUpdater::~SumoFilterUpdater() = default;

void SumoFilterUpdater::Start() {
  if (started_ || !sumo_update::UpdatesEnabled()) {
    return;
  }
  started_ = true;
  first_.Start(FROM_HERE, kFirstCheckDelay,
               base::BindOnce(&SumoFilterUpdater::Check,
                              weak_factory_.GetWeakPtr()));
  daily_.Start(FROM_HERE, kCheckInterval,
               base::BindRepeating(&SumoFilterUpdater::Check,
                                   weak_factory_.GetWeakPtr()));
}

void SumoFilterUpdater::AddObserver(Observer* observer) {
  observers_.AddObserver(observer);
}

void SumoFilterUpdater::RemoveObserver(Observer* observer) {
  observers_.RemoveObserver(observer);
}

void SumoFilterUpdater::Check() {
  if (checking_) {
    return;
  }
  checking_ = true;
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
      base::BindOnce(&ReadStoredVersion, FiltersDir()),
      base::BindOnce(&SumoFilterUpdater::OnStoredVersion,
                     weak_factory_.GetWeakPtr()));
}

void SumoFilterUpdater::OnStoredVersion(std::string stored_version) {
  stored_version_ = std::move(stored_version);
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
  Fetch(FiltersBaseUrl().Resolve("manifest.json"),
        kMaxManifestSize,
        base::BindOnce(&SumoFilterUpdater::OnManifest,
                       weak_factory_.GetWeakPtr()));
#else
  Finish();
#endif
}

void SumoFilterUpdater::Fetch(
    const GURL& url,
    size_t max_size,
    base::OnceCallback<void(std::optional<std::string>)> done) {
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = url;
  request->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  loader_ = network::SimpleURLLoader::Create(std::move(request),
                                             kTrafficAnnotation);
  loader_->SetRetryOptions(
      1, network::SimpleURLLoader::RETRY_ON_NETWORK_CHANGE);
  loader_->DownloadToString(g_browser_process->shared_url_loader_factory().get(),
                            std::move(done), max_size);
}

void SumoFilterUpdater::OnManifest(std::optional<std::string> manifest) {
  if (!manifest) {
    LOG(WARNING) << "sumo_shields: filter manifest fetch failed";
    return Finish();
  }
  manifest_ = std::move(*manifest);
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
  Fetch(FiltersBaseUrl().Resolve("manifest.json.sig"),
        kMaxSignatureSize,
        base::BindOnce(&SumoFilterUpdater::OnSignature,
                       weak_factory_.GetWeakPtr()));
#else
  Finish();
#endif
}

void SumoFilterUpdater::OnSignature(std::optional<std::string> signature) {
  std::string sig(signature.value_or(std::string()));
  sig.erase(std::remove_if(sig.begin(), sig.end(),
                           [](char c) { return c == '\n' || c == '\r'; }),
            sig.end());
  if (!VerifySignature(manifest_, sig, sumo_update::PublicKey())) {
    LOG(ERROR) << "sumo_shields: filter manifest signature invalid; ignored";
    return Finish();
  }
  std::optional<base::DictValue> parsed =
      base::JSONReader::ReadDict(manifest_, base::JSON_PARSE_RFC);
  const std::string* version = parsed ? parsed->FindString("version") : nullptr;
  const base::ListValue* lists = parsed ? parsed->FindList("lists") : nullptr;
  if (!version || !lists || lists->empty()) {
    LOG(ERROR) << "sumo_shields: filter manifest malformed; ignored";
    return Finish();
  }
  // Versions are UTC timestamps (YYYYMMDDHHMMSS): only a newer set installs,
  // so an old signed manifest replayed by the network can't roll lists back.
  if (version->size() != 14 || !std::ranges::all_of(*version, [](char c) { return base::IsAsciiDigit(c); }) ||
      (!stored_version_.empty() && *version <= stored_version_)) {
    return Finish();
  }
  lists_.clear();
  for (const base::Value& item : *lists) {
    const base::DictValue* entry = item.GetIfDict();
    const std::string* name = entry ? entry->FindString("name") : nullptr;
    const std::string* sha256 = entry ? entry->FindString("gz_sha256") : nullptr;
    std::optional<int> size = entry ? entry->FindInt("gz_size") : std::nullopt;
    std::optional<int> unpacked = entry ? entry->FindInt("size") : std::nullopt;
    if (!name || !IsKnownList(*name) || !sha256 || sha256->size() != 64 ||
        !size || *size <= 0 || static_cast<size_t>(*size) > kMaxListSize ||
        !unpacked || *unpacked <= 0 ||
        static_cast<size_t>(*unpacked) > kMaxListSize) {
      LOG(ERROR) << "sumo_shields: filter manifest names a bad list; ignored";
      return Finish();
    }
    lists_.push_back({*name, *sha256, static_cast<size_t>(*size),
                      static_cast<size_t>(*unpacked)});
  }
  version_ = *version;
  bodies_.clear();
  FetchNextList();
}

void SumoFilterUpdater::FetchNextList() {
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
  const ListEntry& entry = lists_[bodies_.size()];
  Fetch(FiltersBaseUrl().Resolve(entry.name + ".gz"), entry.size,
        base::BindOnce(&SumoFilterUpdater::OnList, weak_factory_.GetWeakPtr()));
#else
  Finish();
#endif
}

void SumoFilterUpdater::OnList(std::optional<std::string> body) {
  const ListEntry& entry = lists_[bodies_.size()];
  if (!body || body->size() != entry.size ||
      base::ToLowerASCII(base::HexEncode(crypto::SHA256HashString(*body))) !=
          entry.sha256) {
    LOG(ERROR) << "sumo_shields: filter list " << entry.name
               << " failed its size or SHA-256 check; update dropped";
    return Finish();
  }
  bodies_.push_back(std::move(*body));
  if (bodies_.size() < lists_.size()) {
    return FetchNextList();
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
      base::BindOnce(&SumoFilterUpdater::InstallLists, FiltersDir(), manifest_,
                     std::move(lists_), std::move(bodies_)),
      base::BindOnce(&SumoFilterUpdater::OnInstalled,
                     weak_factory_.GetWeakPtr()));
}

void SumoFilterUpdater::OnInstalled(bool ok) {
  if (ok) {
    LOG(INFO) << "sumo_shields: filter lists updated to " << version_;
    for (Observer& observer : observers_) {
      observer.OnFilterListsUpdated();
    }
  } else {
    LOG(ERROR) << "sumo_shields: could not unpack or write the updated lists";
  }
  Finish();
}

void SumoFilterUpdater::Finish() {
  loader_.reset();
  manifest_.clear();
  bodies_.clear();
  lists_.clear();
  checking_ = false;
}

}  // namespace sumo_shields
