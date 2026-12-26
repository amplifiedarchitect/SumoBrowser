// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/devtools/protocol/shields_handler.h"

#include <utility>
#include <vector>

#include "chrome/browser/devtools/devtools_browser_context_manager.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
#include "chrome/browser/sumo_shields/sumo_shields_tab_helper.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/prefs/pref_service.h"
#include "components/sessions/content/session_tab_helper.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"

using protocol::Response;

namespace {

constexpr size_t kMaxBlockedHosts = 20;

content::WebContents* FindTab(int tab_id) {
  content::WebContents* found = nullptr;
  ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
      [tab_id, &found](BrowserWindowInterface* bwi) {
        TabStripModel* tab_strip = bwi->GetTabStripModel();
        for (int i = 0; i < tab_strip->count(); ++i) {
          content::WebContents* wc = tab_strip->GetWebContentsAt(i);
          SessionID sid = sessions::SessionTabHelper::IdForTab(wc);
          if (sid.is_valid() && sid.id() == tab_id) {
            found = wc;
            return false;
          }
        }
        return true;
      });
  return found;
}

std::unique_ptr<protocol::Shields::SiteStatus> BuildStatus(
    const PrefService* prefs,
    const std::string& host,
    content::WebContents* contents) {
  const std::optional<bool> site = sumo_shields::GetSiteOverride(prefs, host);
  auto status = protocol::Shields::SiteStatus::Create()
                    .SetHost(host)
                    .SetEnabled(sumo_shields::IsShieldsOnForHost(prefs, host))
                    .SetSiteOverride(site.has_value())
                    .SetGlobalEnabled(
                        prefs->GetBoolean(sumo_shields::kShieldsEnabledPref))
                    .SetProtections(
                        protocol::Shields::Protections::Create()
                            .SetAds(sumo_shields::IsCategoryOnForHost(
                                prefs, host, sumo_shields::Category::kAds))
                            .SetFingerprinting(
                                sumo_shields::IsCategoryOnForHost(
                                    prefs, host,
                                    sumo_shields::Category::kFingerprinting))
                            .SetCookies(sumo_shields::IsCategoryOnForHost(
                                prefs, host, sumo_shields::Category::kCookies))
                            .SetHttps(sumo_shields::IsCategoryOnForHost(
                                prefs, host,
                                sumo_shields::Category::kHttpsUpgrade))
                            .Build())
                    .Build();
  if (contents) {
    const auto* helper =
        sumo_shields::SumoShieldsTabHelper::FromWebContents(contents);
    auto hosts =
        std::make_unique<protocol::Array<protocol::Shields::BlockedHost>>();
    if (helper) {
      for (const auto& [blocked_host, count] :
           helper->TopBlockedHosts(kMaxBlockedHosts)) {
        hosts->push_back(protocol::Shields::BlockedHost::Create()
                             .SetHost(blocked_host)
                             .SetCount(count)
                             .Build());
      }
    }
    status->SetBlockedCount(helper ? helper->blocked_count() : 0);
    status->SetBlockedHosts(std::move(hosts));
  }
  return status;
}

}  // namespace

ShieldsHandler::ShieldsHandler(protocol::UberDispatcher* dispatcher,
                               const std::string& target_id)
    : target_id_(target_id) {
  protocol::Shields::Dispatcher::wire(dispatcher, this);
}

ShieldsHandler::~ShieldsHandler() = default;

Profile* ShieldsHandler::GetDefaultProfile() const {
  auto host = content::DevToolsAgentHost::GetForId(target_id_);
  if (host && host->GetBrowserContext()) {
    return Profile::FromBrowserContext(host->GetBrowserContext());
  }
  // Browser-level targets have no BrowserContext; use the active window's, or the last used one if none is open.
  BrowserWindowInterface* bwi =
      GetLastActiveBrowserWindowInterfaceWithAnyProfile();
  return bwi ? bwi->GetProfile() : ProfileManager::GetLastUsedProfile();
}

Response ShieldsHandler::Resolve(
    const std::optional<std::string>& target_id,
    const std::optional<int>& tab_id,
    const std::optional<std::string>& url,
    const std::optional<std::string>& browser_context_id,
    content::WebContents** out_contents,
    Profile** out_profile,
    std::string* out_host) const {
  const int given = target_id.has_value() + tab_id.has_value() + url.has_value();
  if (given != 1) {
    return Response::InvalidParams("Give exactly one of targetId, tabId, url");
  }

  content::WebContents* contents = nullptr;
  if (target_id) {
    auto host = content::DevToolsAgentHost::GetForId(*target_id);
    contents = host ? host->GetWebContents() : nullptr;
    if (!contents) {
      return Response::InvalidParams("No page with given targetId");
    }
  } else if (tab_id) {
    contents = FindTab(*tab_id);
    if (!contents) {
      return Response::InvalidParams("No tab with given tabId");
    }
  }

  Profile* profile = nullptr;
  if (contents) {
    profile = Profile::FromBrowserContext(contents->GetBrowserContext());
  } else if (browser_context_id) {
    profile = DevToolsBrowserContextManager::GetInstance().GetProfileById(
        *browser_context_id);
    if (!profile) {
      return Response::InvalidParams("Failed to find browser context for id " +
                                     *browser_context_id);
    }
  } else {
    profile = GetDefaultProfile();
  }
  if (!profile) {
    return Response::ServerError("No browser profile");
  }

  const GURL page_url =
      contents ? contents->GetLastCommittedURL() : GURL(*url);
  std::string host = sumo_shields::SiteKeyForUrl(page_url);
  if (host.empty() && url && page_url.host().empty()) {
    // A bare host such as "www.example.com".
    host = sumo_shields::SiteKeyForUrl(GURL("https://" + *url));
  }
  if (host.empty()) {
    return Response::InvalidParams(
        "Shields apply to http and https pages only: " + page_url.spec());
  }

  *out_contents = contents;
  *out_profile = profile;
  *out_host = std::move(host);
  return Response::Success();
}

Response ShieldsHandler::GetStatus(
    std::optional<std::string> target_id,
    std::optional<int> tab_id,
    std::optional<std::string> url,
    std::optional<std::string> browser_context_id,
    std::unique_ptr<protocol::Shields::SiteStatus>* out_status) {
  content::WebContents* contents = nullptr;
  Profile* profile = nullptr;
  std::string host;
  Response response = Resolve(target_id, tab_id, url, browser_context_id,
                              &contents, &profile, &host);
  if (!response.IsSuccess()) {
    return response;
  }
  *out_status = BuildStatus(profile->GetPrefs(), host, contents);
  return Response::Success();
}

Response ShieldsHandler::SetSiteEnabled(
    bool enabled,
    std::optional<std::string> target_id,
    std::optional<int> tab_id,
    std::optional<std::string> url,
    std::optional<bool> reload,
    std::optional<std::string> browser_context_id,
    std::unique_ptr<protocol::Shields::SiteStatus>* out_status) {
  content::WebContents* contents = nullptr;
  Profile* profile = nullptr;
  std::string host;
  Response response = Resolve(target_id, tab_id, url, browser_context_id,
                              &contents, &profile, &host);
  if (!response.IsSuccess()) {
    return response;
  }
  sumo_shields::SetShieldsForHost(profile->GetPrefs(), host, enabled);
  if (contents && reload.value_or(true)) {
    contents->GetController().Reload(content::ReloadType::NORMAL,
                                     /*check_for_repost=*/false);
  }
  *out_status = BuildStatus(profile->GetPrefs(), host, contents);
  return Response::Success();
}

Response ShieldsHandler::SetSiteProtection(
    const std::string& protection,
    bool enabled,
    std::optional<std::string> target_id,
    std::optional<int> tab_id,
    std::optional<std::string> url,
    std::optional<bool> reload,
    std::optional<std::string> browser_context_id,
    std::unique_ptr<protocol::Shields::SiteStatus>* out_status) {
  const std::optional<sumo_shields::Category> category =
      sumo_shields::CategoryFromKey(protection);
  if (!category) {
    return Response::InvalidParams("Unknown protection: " + protection);
  }
  content::WebContents* contents = nullptr;
  Profile* profile = nullptr;
  std::string host;
  Response response = Resolve(target_id, tab_id, url, browser_context_id,
                              &contents, &profile, &host);
  if (!response.IsSuccess()) {
    return response;
  }
  sumo_shields::SetCategoryForHost(profile->GetPrefs(), host, *category,
                                   enabled);
  if (contents && reload.value_or(true)) {
    contents->GetController().Reload(content::ReloadType::NORMAL,
                                     /*check_for_repost=*/false);
  }
  *out_status = BuildStatus(profile->GetPrefs(), host, contents);
  return Response::Success();
}
