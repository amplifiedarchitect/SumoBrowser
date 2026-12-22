// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sumo Shields adblock service. One per BrowserContext. Owns the adblock-rust
// engine on a dedicated background sequence and answers block/allow queries
// asynchronously for the network-layer proxying factory.

#ifndef CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_SERVICE_H_
#define CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_SERVICE_H_

#include <stdint.h>

#include <string>
#include <string_view>
#include <vector>

#include "base/functional/callback_forward.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/threading/sequence_bound.h"
#include "base/token.h"
#include "base/scoped_observation.h"
#include "components/prefs/pref_change_registrar.h"
#include "chrome/browser/sumo_shields/adblock_engine.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
#include "chrome/browser/sumo_shields/sumo_filter_updater.h"
#include "components/keyed_service/core/keyed_service.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "url/gurl.h"

class PrefService;
class Profile;

namespace sumo_shields {

class AdblockService : public KeyedService,
                       public SumoFilterUpdater::Observer {
 public:
  // `prefs` (the profile's PrefService) holds the global switch and the
  // per-site settings (sumo_shields_site_settings.h); may be null in tests, in
  // which case shields are on everywhere.
  // `profile` (may be null in tests) gets Shields' cookies choices applied to
  // its cookie settings whenever they change (sumo_shields_cookies.h).
  explicit AdblockService(PrefService* prefs, Profile* profile = nullptr);
  AdblockService(const AdblockService&) = delete;
  AdblockService& operator=(const AdblockService&) = delete;
  ~AdblockService() override;

  // Whether Shields block on pages whose top-level host is `host`: the site's
  // own setting, else the global switch. Cheap, UI thread.
  bool IsEnabledForHost(std::string_view host) const;
  // False only when the global switch is off and no site turned Shields on.
  bool IsEnabledAnywhere() const;
  // The toolbar switch / agent tool: Shields on or off for `host`, remembered.
  void SetEnabledForHost(std::string_view host, bool enabled);

  // Whether one kind of protection is on for pages whose top-level host is
  // `host` (sumo_shields_site_settings.h).
  bool IsCategoryOnForHost(std::string_view host, Category category) const;

  // The fingerprinting-protection seed for pages whose top-level page is
  // `top_url`: HMAC-SHA256 of the site (eTLD+1) under this profile's session
  // key, so a site sees the same values all session, another site or the
  // next session other values, and each Incognito or Tor profile its own.
  // Zero when fingerprinting protection is off for the page.
  base::Token FarblingTokenFor(const GURL& top_url) const;

  // Asynchronously evaluates a request. `callback` is run on the calling
  // sequence with true if the request should be blocked. Never blocks. The
  // caller checks IsEnabledForHost() for the page first.
  void ShouldBlock(const GURL& url,
                   const std::string& source_host,
                   network::mojom::RequestDestination destination,
                   const std::string& method,
                   base::OnceCallback<void(bool)> callback);

  // Asynchronously fetches the JSON-serialized cosmetic/scriptlet resources for
  // `url` (adblock-rust's UrlSpecificResources). The renderer uses the
  // `injected_script` field to neutralise scriptlet-blocked ads such as
  // YouTube pre-roll. `callback` runs on the calling sequence. The caller
  // checks IsEnabledForHost() for the page first. Never blocks.
  void GetCosmeticResources(const GURL& url,
                            base::OnceCallback<void(std::string)> callback);

  // Asynchronously fetches the generic class/id hiding selectors for classes
  // and ids a page has shown (dynamic element hiding). Never blocks.
  void HiddenClassIdSelectors(
      std::vector<std::string> classes,
      std::vector<std::string> ids,
      std::vector<std::string> exceptions,
      base::OnceCallback<void(const std::vector<std::string>&)> callback);

  // Asynchronously fetches the total blocked-request count (for UI/diagnostics).
  void GetBlockedCount(base::OnceCallback<void(uint64_t)> callback);

  base::WeakPtr<AdblockService> GetWeakPtr();

  // SumoFilterUpdater::Observer: rebuild the engine from the new lists.
  void OnFilterListsUpdated() override;

 private:
  void OnDefaultListLoaded(bool ok);
  // Brings Chromium's third-party-cookie exceptions in line with every site
  // that has its own Shields choice, and with any site that had one before.
  void ReconcileCookies();

  base::SequenceBound<AdblockEngine> engine_;
  const raw_ptr<PrefService> prefs_;
  const raw_ptr<Profile> profile_;
  PrefChangeRegistrar pref_change_registrar_;
  // The hosts with their own Shields choice at the last ReconcileCookies().
  std::vector<std::string> cookie_hosts_;
  // New for every profile instance, never stored: the session part of the
  // fingerprinting seed.
  const base::Token farbling_session_key_ = base::Token::CreateRandom();
  // Set true once the engine finishes building; gates the synchronous cosmetic
  // query so it never blocks a renderer behind the initial engine build.
  bool engine_loaded_ = false;
  base::ScopedObservation<SumoFilterUpdater, SumoFilterUpdater::Observer>
      updater_observation_{this};

  base::WeakPtrFactory<AdblockService> weak_factory_{this};
};

}  // namespace sumo_shields

#endif  // CHROME_BROWSER_SUMO_SHIELDS_ADBLOCK_SERVICE_H_
