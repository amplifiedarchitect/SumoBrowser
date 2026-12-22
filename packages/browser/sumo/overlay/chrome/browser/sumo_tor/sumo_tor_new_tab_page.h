// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_SUMO_TOR_SUMO_TOR_NEW_TAB_PAGE_H_
#define CHROME_BROWSER_SUMO_TOR_SUMO_TOR_NEW_TAB_PAGE_H_

#include <string>

#include "base/scoped_observation.h"
#include "base/values.h"
#include "chrome/browser/sumo_tor/sumo_tor_launcher.h"
#include "content/public/browser/web_ui_message_handler.h"

namespace sumo_tor {

// The new tab page of a Tor window (chrome://newtab in a Tor profile, served by
// NTPResourceCache): what Tor protects and what it does not, Tor's connection
// state (live, SumoTorNewTabHandler), and where "New Tor connection for this
// site" is. Sumo's dark look, like the Tor window's frame.
std::string TorNewTabHtml();

// chrome.send("sumoTorStatus") from the page: answers, then pushes every change
// of Tor's state to window.sumoTorStatus({state, progress, step, error,
// bridges}). chrome.send("sumoTorRetry") starts tor again after a failure.
class SumoTorNewTabHandler : public content::WebUIMessageHandler,
                             public SumoTorLauncher::Observer {
 public:
  SumoTorNewTabHandler();
  SumoTorNewTabHandler(const SumoTorNewTabHandler&) = delete;
  SumoTorNewTabHandler& operator=(const SumoTorNewTabHandler&) = delete;
  ~SumoTorNewTabHandler() override;

  // content::WebUIMessageHandler:
  void RegisterMessages() override;
  void OnJavascriptAllowed() override;
  void OnJavascriptDisallowed() override;

 private:
  // SumoTorLauncher::Observer:
  void OnTorStateChanged() override;

  void HandleStatus(const base::ListValue& args);
  void HandleRetry(const base::ListValue& args);
  void SendStatus();

  base::ScopedObservation<SumoTorLauncher, SumoTorLauncher::Observer>
      tor_observation_{this};
};

}  // namespace sumo_tor

#endif  // CHROME_BROWSER_SUMO_TOR_SUMO_TOR_NEW_TAB_PAGE_H_
