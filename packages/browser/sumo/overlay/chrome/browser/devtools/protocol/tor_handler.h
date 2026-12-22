// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// CDP Tor domain (Tor.pdl): the agent tool sumo_tor_open opens pages in a Tor
// window and waits for Tor to connect.

#ifndef CHROME_BROWSER_DEVTOOLS_PROTOCOL_TOR_HANDLER_H_
#define CHROME_BROWSER_DEVTOOLS_PROTOCOL_TOR_HANDLER_H_

#include <memory>
#include <optional>
#include <string>

#include "base/memory/weak_ptr.h"
#include "chrome/browser/devtools/protocol/tor.h"

class Profile;

namespace content {
class WebContents;
}

class TorHandler : public protocol::Tor::Backend {
 public:
  TorHandler(protocol::UberDispatcher* dispatcher,
             const std::string& target_id);
  TorHandler(const TorHandler&) = delete;
  TorHandler& operator=(const TorHandler&) = delete;
  ~TorHandler() override;

  // Tor::Backend:
  protocol::Response GetStatus(
      std::unique_ptr<protocol::Tor::Status>* out_status) override;
  void NewCircuitForSite(
      const std::string& target_id,
      std::unique_ptr<NewCircuitForSiteCallback> callback) override;
  protocol::Response GetOnionLocation(
      const std::string& target_id,
      std::optional<std::string>* out_onion_url) override;
  void OpenOnionLocation(
      const std::string& target_id,
      std::unique_ptr<OpenOnionLocationCallback> callback) override;
  void OpenWindow(std::optional<std::string> url,
                  std::optional<std::string> browser_context_id,
                  std::unique_ptr<OpenWindowCallback> callback) override;

 private:
  Profile* GetDefaultProfile() const;
  void OnWindowOpened(std::unique_ptr<OpenWindowCallback> callback,
                      content::WebContents* contents);

  const std::string target_id_;
  base::WeakPtrFactory<TorHandler> weak_factory_{this};
};

#endif  // CHROME_BROWSER_DEVTOOLS_PROTOCOL_TOR_HANDLER_H_
