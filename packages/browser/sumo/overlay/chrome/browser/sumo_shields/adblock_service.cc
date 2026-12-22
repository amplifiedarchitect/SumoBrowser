// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_shields/adblock_service.h"

#include <algorithm>
#include <string>
#include <utility>

#include "base/base_paths.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/numerics/byte_conversions.h"
#include "base/path_service.h"
#include "base/task/task_traits.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/sumo_shields/adblock_request_util.h"
#include "chrome/browser/sumo_shields/sumo_shields_cookies.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
#include "components/content_settings/core/common/pref_names.h"
#include "components/prefs/pref_service.h"
#include "crypto/hmac.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"

namespace sumo_shields {

namespace {

// The bundled filter corpus + scriptlet resources are staged next to the
// executable (see the copy() targets in BUILD.gn) and loaded at startup. The
// engine derives the individual filenames from this directory.
base::FilePath BundledAssetsDir() {
  base::FilePath dir;
  if (!base::PathService::Get(base::DIR_ASSETS, &dir)) {
    return base::FilePath();
  }
  return dir;
}

}  // namespace

AdblockService::AdblockService(PrefService* prefs, Profile* profile)
    : engine_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskPriority::USER_BLOCKING})),
      prefs_(prefs),
      profile_(profile) {
  if (prefs_ && profile_) {
    pref_change_registrar_.Init(prefs_);
    const auto reconcile = base::BindRepeating(
        &AdblockService::ReconcileCookies, base::Unretained(this));
    pref_change_registrar_.Add(kShieldsSitesPref, reconcile);
    pref_change_registrar_.Add(kSiteCategoriesPref, reconcile);
    pref_change_registrar_.Add(prefs::kCookieControlsMode, reconcile);
    ReconcileCookies();
  }
  // Build the engine (bootstrap list + bundled EasyList/EasyPrivacy) on the
  // engine sequence; reading the bundled file is why the sequence MayBlock.
  engine_.AsyncCall(&AdblockEngine::Initialize)
      .WithArgs(BundledAssetsDir(), SumoFilterUpdater::FiltersDir())
      .Then(base::BindOnce(&AdblockService::OnDefaultListLoaded,
                           weak_factory_.GetWeakPtr()));
  // The official build keeps the lists current; elsewhere Start() is a no-op.
  SumoFilterUpdater::GetInstance()->Start();
  updater_observation_.Observe(SumoFilterUpdater::GetInstance());
}

void AdblockService::OnFilterListsUpdated() {
  engine_.AsyncCall(&AdblockEngine::Initialize)
      .WithArgs(BundledAssetsDir(), SumoFilterUpdater::FiltersDir())
      .Then(base::BindOnce(&AdblockService::OnDefaultListLoaded,
                           weak_factory_.GetWeakPtr()));
}

AdblockService::~AdblockService() = default;

bool AdblockService::IsEnabledForHost(std::string_view host) const {
  return IsShieldsOnForHost(prefs_, host);
}

bool AdblockService::IsEnabledAnywhere() const {
  return IsShieldsOnAnywhere(prefs_);
}

void AdblockService::SetEnabledForHost(std::string_view host, bool enabled) {
  SetShieldsForHost(prefs_, host, enabled);
  LOG(INFO) << "sumo_shields: shields " << (enabled ? "on" : "off") << " for "
            << host;
}

bool AdblockService::IsCategoryOnForHost(std::string_view host,
                                         Category category) const {
  return sumo_shields::IsCategoryOnForHost(prefs_, host, category);
}

base::Token AdblockService::FarblingTokenFor(const GURL& top_url) const {
  if (!top_url.is_valid() || !top_url.SchemeIsHTTPOrHTTPS() ||
      !IsCategoryOnForHost(top_url.host(), Category::kFingerprinting)) {
    return base::Token();
  }
  // The site: eTLD+1, or the whole host for IP addresses and single labels.
  std::string site = net::registry_controlled_domains::GetDomainAndRegistry(
      top_url,
      net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
  if (site.empty()) {
    site = std::string(top_url.host());
  }
  const auto mac = crypto::hmac::SignSha256(farbling_session_key_.AsBytes(),
                                            base::as_byte_span(site));
  const base::Token token(
      base::U64FromNativeEndian(base::span(mac).first<8u>()),
      base::U64FromNativeEndian(base::span(mac).subspan<8u, 8u>()));
  // Zero means off; a zero HMAC is as good as impossible, but never send it.
  return token.is_zero() ? base::Token(1, 1) : token;
}

void AdblockService::ReconcileCookies() {
  std::vector<std::string> hosts = HostsWithCategoryOverrides(prefs_);
  for (const auto [host, value] : prefs_->GetDict(kShieldsSitesPref)) {
    hosts.push_back(host);
  }
  std::ranges::sort(hosts);
  hosts.erase(std::ranges::unique(hosts).begin(), hosts.end());
  // Every host that has a choice now, and every host that had one before (a
  // Reset in Settings removes it: its exception goes too).
  std::vector<std::string> all = hosts;
  all.insert(all.end(), cookie_hosts_.begin(), cookie_hosts_.end());
  std::ranges::sort(all);
  all.erase(std::ranges::unique(all).begin(), all.end());
  for (const std::string& host : all) {
    ApplyCookiesForHost(profile_, host);
  }
  cookie_hosts_ = std::move(hosts);
}

void AdblockService::OnDefaultListLoaded(bool ok) {
  engine_loaded_ = ok;
  LOG(INFO) << "sumo_shields: default filter list loaded ok=" << ok;
}

void AdblockService::ShouldBlock(
    const GURL& url,
    const std::string& source_host,
    network::mojom::RequestDestination destination,
    const std::string& method,
    base::OnceCallback<void(bool)> callback) {
  engine_.AsyncCall(&AdblockEngine::ShouldBlock)
      .WithArgs(url, source_host, RequestDestinationToAdblockType(destination),
                method)
      .Then(std::move(callback));
}

void AdblockService::GetCosmeticResources(
    const GURL& url,
    base::OnceCallback<void(std::string)> callback) {
  // Not gated on the engine being built: the call queues behind the engine
  // build on the engine sequence, so a page that starts loading during cold
  // start waits for its scriptlets (once, a few seconds at most) instead of
  // loading without them (an ad on that first page would get through). The
  // service is created with the profile (see the factory),
  // so the build usually finishes before the first navigation.
  VLOG(1) << "sumo_shields: GetCosmeticResources url=" << url.spec()
          << " engine_loaded=" << engine_loaded_;
  engine_.AsyncCall(&AdblockEngine::UrlCosmeticResources)
      .WithArgs(url.spec())
      .Then(std::move(callback));
}

void AdblockService::HiddenClassIdSelectors(
    std::vector<std::string> classes,
    std::vector<std::string> ids,
    std::vector<std::string> exceptions,
    base::OnceCallback<void(const std::vector<std::string>&)> callback) {
  engine_.AsyncCall(&AdblockEngine::HiddenClassIdSelectors)
      .WithArgs(std::move(classes), std::move(ids), std::move(exceptions))
      .Then(std::move(callback));
}

void AdblockService::GetBlockedCount(
    base::OnceCallback<void(uint64_t)> callback) {
  engine_.AsyncCall(&AdblockEngine::blocked_count).Then(std::move(callback));
}

base::WeakPtr<AdblockService> AdblockService::GetWeakPtr() {
  return weak_factory_.GetWeakPtr();
}

}  // namespace sumo_shields
