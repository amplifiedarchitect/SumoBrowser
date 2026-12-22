// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// CDP Shields domain (Shields.pdl): the agent tools sumo_shields_status and
// sumo_shields_set read what the address-bar Shields button shows and flip its
// "Shields for this site" switch.

#ifndef CHROME_BROWSER_DEVTOOLS_PROTOCOL_SHIELDS_HANDLER_H_
#define CHROME_BROWSER_DEVTOOLS_PROTOCOL_SHIELDS_HANDLER_H_

#include <memory>
#include <optional>
#include <string>

#include "chrome/browser/devtools/protocol/shields.h"

class Profile;

namespace content {
class WebContents;
}

class ShieldsHandler : public protocol::Shields::Backend {
 public:
  ShieldsHandler(protocol::UberDispatcher* dispatcher,
                 const std::string& target_id);
  ShieldsHandler(const ShieldsHandler&) = delete;
  ShieldsHandler& operator=(const ShieldsHandler&) = delete;
  ~ShieldsHandler() override;

  // Shields::Backend:
  protocol::Response GetStatus(
      std::optional<std::string> target_id,
      std::optional<int> tab_id,
      std::optional<std::string> url,
      std::optional<std::string> browser_context_id,
      std::unique_ptr<protocol::Shields::SiteStatus>* out_status) override;
  protocol::Response SetSiteEnabled(
      bool enabled,
      std::optional<std::string> target_id,
      std::optional<int> tab_id,
      std::optional<std::string> url,
      std::optional<bool> reload,
      std::optional<std::string> browser_context_id,
      std::unique_ptr<protocol::Shields::SiteStatus>* out_status) override;
  protocol::Response SetSiteProtection(
      const std::string& protection,
      bool enabled,
      std::optional<std::string> target_id,
      std::optional<int> tab_id,
      std::optional<std::string> url,
      std::optional<bool> reload,
      std::optional<std::string> browser_context_id,
      std::unique_ptr<protocol::Shields::SiteStatus>* out_status) override;

 private:
  // Resolves the tab (targetId or tabId) or the URL and its profile. Exactly
  // one of targetId, tabId, url must be given.
  protocol::Response Resolve(const std::optional<std::string>& target_id,
                             const std::optional<int>& tab_id,
                             const std::optional<std::string>& url,
                             const std::optional<std::string>& browser_context_id,
                             content::WebContents** out_contents,
                             Profile** out_profile,
                             std::string* out_host) const;
  Profile* GetDefaultProfile() const;

  const std::string target_id_;
};

#endif  // CHROME_BROWSER_DEVTOOLS_PROTOCOL_SHIELDS_HANDLER_H_
