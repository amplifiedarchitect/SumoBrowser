// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_tor/sumo_onion_navigation_throttle.h"

#include <memory>

#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
#include "chrome/browser/ui/sumo_tor/sumo_onion_location_tab_helper.h"
#include "chrome/browser/ui/sumo_tor/sumo_tor_window.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "content/public/browser/web_contents.h"
#include "net/base/url_util.h"
#include "url/gurl.h"

namespace sumo_tor {

namespace {

bool IsOnion(const GURL& url) {
  return url.SchemeIsHTTPOrHTTPS() &&
         (url.host() == "onion" || url.host().ends_with(".onion"));
}

}  // namespace

// static
void SumoOnionNavigationThrottle::MaybeCreateAndAdd(
    content::NavigationThrottleRegistry& registry) {
  content::WebContents* contents = registry.GetNavigationHandle().GetWebContents();
  // Every tab, Tor windows too, reads a page's Onion-Location.
  if (contents && registry.GetNavigationHandle().IsInPrimaryMainFrame()) {
    SumoOnionLocationTabHelper::CreateForWebContents(contents);
  }
  if (!contents ||
      IsTorProfile(Profile::FromBrowserContext(contents->GetBrowserContext()))) {
    return;
  }
  registry.AddThrottle(std::make_unique<SumoOnionNavigationThrottle>(registry));
}

SumoOnionNavigationThrottle::SumoOnionNavigationThrottle(
    content::NavigationThrottleRegistry& registry)
    : content::NavigationThrottle(registry) {}

SumoOnionNavigationThrottle::~SumoOnionNavigationThrottle() = default;

content::NavigationThrottle::ThrottleCheckResult
SumoOnionNavigationThrottle::WillStartRequest() {
  return Check();
}

content::NavigationThrottle::ThrottleCheckResult
SumoOnionNavigationThrottle::WillRedirectRequest() {
  return Check();
}

content::NavigationThrottle::ThrottleCheckResult
SumoOnionNavigationThrottle::Check() {
  const GURL& url = navigation_handle()->GetURL();
  if (!IsOnion(url)) {
    return PROCEED;
  }
  if (navigation_handle()->IsInPrimaryMainFrame()) {
    // The tab stays where it is and offers the address in a Tor window.
    OfferOnionInTorWindow(navigation_handle()->GetWebContents(), url);
    return CANCEL_AND_IGNORE;
  }
  return BLOCK_REQUEST;
}

const char* SumoOnionNavigationThrottle::GetNameForLogging() {
  return "SumoOnionNavigationThrottle";
}

}  // namespace sumo_tor
