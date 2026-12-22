// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Outside Tor windows a .onion address never loads: Chromium would hand the
// name to the system DNS resolver, which tells the DNS provider which onion
// site the user wanted (RFC 7686 says it must not; net/dns refuses .onion too).
// A page navigation is cancelled (the tab stays where it was) and the tab
// offers to open the address in a Tor window; a frame is blocked.

#ifndef CHROME_BROWSER_UI_SUMO_TOR_SUMO_ONION_NAVIGATION_THROTTLE_H_
#define CHROME_BROWSER_UI_SUMO_TOR_SUMO_ONION_NAVIGATION_THROTTLE_H_

#include "content/public/browser/navigation_throttle.h"

namespace content {
class NavigationThrottleRegistry;
}

namespace sumo_tor {

class SumoOnionNavigationThrottle : public content::NavigationThrottle {
 public:
  // Adds the throttle to navigations outside Tor windows.
  static void MaybeCreateAndAdd(content::NavigationThrottleRegistry& registry);

  explicit SumoOnionNavigationThrottle(
      content::NavigationThrottleRegistry& registry);
  SumoOnionNavigationThrottle(const SumoOnionNavigationThrottle&) = delete;
  SumoOnionNavigationThrottle& operator=(const SumoOnionNavigationThrottle&) =
      delete;
  ~SumoOnionNavigationThrottle() override;

  // content::NavigationThrottle:
  ThrottleCheckResult WillStartRequest() override;
  ThrottleCheckResult WillRedirectRequest() override;
  const char* GetNameForLogging() override;

 private:
  ThrottleCheckResult Check();
};

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_UI_SUMO_TOR_SUMO_ONION_NAVIGATION_THROTTLE_H_
