// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_tor/sumo_tor_profile.h"

#include <sstream>
#include <string>

#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/scoped_multi_source_observation.h"
#include "base/strings/string_number_conversions.h"
#include "chrome/browser/profiles/profile_observer.h"
#include "chrome/browser/sumo_tor/sumo_tor_launcher.h"
#include "chrome/common/pref_names.h"
#include "components/prefs/pref_service.h"
#include "components/safe_browsing/core/common/safe_browsing_prefs.h"
#include "net/base/schemeful_site.h"
#include "net/proxy_resolution/proxy_config.h"
#include "net/proxy_resolution/proxy_config_service_fixed.h"
#include "net/proxy_resolution/proxy_config_with_annotation.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "third_party/blink/public/common/peerconnection/webrtc_ip_handling_policy.h"
#include "url/gurl.h"

namespace sumo_tor {

namespace {

constexpr net::NetworkTrafficAnnotationTag kTorProxyAnnotation =
    net::DefineNetworkTrafficAnnotation("sumo_tor_proxy", R"(
      semantics {
        sender: "Sumo Tor window"
        description:
          "Every request of a Tor window goes to the local tor process over "
          "SOCKS5; tor carries it over the Tor network."
        trigger: "Any request from a page in a Tor window."
        data: "The request, sent to tor on 127.0.0.1."
        destination: LOCAL
      }
      policy {
        cookies_allowed: YES
        cookies_store: "In memory, for the Tor window's session."
        setting: "Tor windows are opened by the user."
        policy_exception_justification: "Not implemented."
      })");

const Profile::OTRProfileID& TorProfileId() {
  static const base::NoDestructor<Profile::OTRProfileID> id(
      Profile::OTRProfileID::CreateUnique(std::string(kTorProfileIdPrefix) +
                                          "Window"));
  return *id;
}

// Counts live Tor profiles; stops tor when the last one goes (its last
// window closed and Chromium destroyed the off-the-record profile).
class TorProfileTracker : public ProfileObserver {
 public:
  static TorProfileTracker* Get() {
    static base::NoDestructor<TorProfileTracker> tracker;
    return tracker.get();
  }

  void Track(Profile* profile) {
    if (!observations_.IsObservingSource(profile)) {
      observations_.AddObservation(profile);
    }
  }

  // ProfileObserver:
  void OnProfileWillBeDestroyed(Profile* profile) override {
    observations_.RemoveObservation(profile);
    if (!observations_.IsObservingAnySource()) {
      SumoTorLauncher::Get()->Stop();
    }
  }

 private:
  base::ScopedMultiSourceObservation<Profile, ProfileObserver> observations_{
      this};
};

void ApplyTorPrefs(PrefService* prefs) {
  // Prefs of an off-the-record profile live in memory: set on every creation.
  prefs->SetString(prefs::kWebRTCIPHandlingPolicy,
                   blink::kWebRTCIPHandlingDisableNonProxiedUdp);
  // prefetch::NetworkPredictionOptions::kDisabled (preloading_prefs.h).
  prefs->SetInteger(prefs::kNetworkPredictionOptions, 2);
  prefs->SetBoolean(::prefs::kSafeBrowsingEnabled, false);
}

}  // namespace

bool IsTorProfileId(const Profile::OTRProfileID& id) {
  // OTRProfileID keeps its string private; operator<< prints it as is.
  std::ostringstream text;
  text << id;
  return text.str().starts_with(kTorProfileIdPrefix);
}

std::string TorCircuitSite(const GURL& url) {
  if (!url.SchemeIsHTTPOrHTTPS()) {
    return std::string();
  }
  return std::string(net::SchemefulSite(url).GetURL().host());
}

bool IsTorProfile(const Profile* profile) {
  return profile && profile->IsOffTheRecord() &&
         IsTorProfileId(profile->GetOTRProfileID());
}

Profile* GetOrCreateTorProfile(Profile* profile) {
  Profile* tor = profile->GetOriginalProfile()->GetOffTheRecordProfile(
      TorProfileId(), /*create_if_needed=*/true);
  if (tor) {
    ApplyTorPrefs(tor->GetPrefs());
    TorProfileTracker::Get()->Track(tor);
  }
  return tor;
}

std::unique_ptr<net::ProxyConfigService> CreateTorProxyConfigService() {
  // Before tor reports its port (it never should be) the proxy is a closed
  // port: requests fail, they never go direct.
  const int port = SumoTorLauncher::Get()->socks_port();
  net::ProxyConfig config;
  config.proxy_rules().ParseFromString(
      "socks5://127.0.0.1:" + base::NumberToString(port > 0 ? port : 9));
  // Localhost too goes to tor (which refuses it): pages in a Tor window cannot
  // reach services on this machine.
  config.proxy_rules().bypass_rules.AddRulesToSubtractImplicit();
  LOG(INFO) << "sumo_tor: Tor profile proxy socks5://127.0.0.1:" << port;
  return std::make_unique<net::ProxyConfigServiceFixed>(
      net::ProxyConfigWithAnnotation(config, kTorProxyAnnotation));
}

}  // namespace sumo_tor
