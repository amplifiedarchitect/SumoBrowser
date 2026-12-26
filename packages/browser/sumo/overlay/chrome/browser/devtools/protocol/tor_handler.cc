// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/devtools/protocol/tor_handler.h"

#include <utility>

#include "base/functional/bind.h"
#include "chrome/browser/devtools/devtools_browser_context_manager.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/sumo_tor/sumo_tor_launcher.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/sumo_tor/sumo_onion_location_tab_helper.h"
#include "chrome/browser/ui/sumo_tor/sumo_tor_window.h"
#include "content/public/browser/devtools_agent_host.h"
#include "content/public/browser/web_contents.h"
#include "url/gurl.h"

using protocol::Response;

namespace {

std::unique_ptr<protocol::Tor::Status> BuildStatus() {
  sumo_tor::SumoTorLauncher* tor = sumo_tor::SumoTorLauncher::Get();
  auto status = protocol::Tor::Status::Create()
                    .SetState(sumo_tor::SumoTorLauncher::StateName(tor->state()))
                    .SetProgress(tor->progress())
                    .SetSocksPort(tor->socks_port())
                    .Build();
  if (!tor->error().empty()) {
    status->SetError(tor->error());
  }
  return status;
}

}  // namespace

TorHandler::TorHandler(protocol::UberDispatcher* dispatcher,
                       const std::string& target_id)
    : target_id_(target_id) {
  protocol::Tor::Dispatcher::wire(dispatcher, this);
}

TorHandler::~TorHandler() = default;

Profile* TorHandler::GetDefaultProfile() const {
  auto host = content::DevToolsAgentHost::GetForId(target_id_);
  if (host && host->GetBrowserContext()) {
    return Profile::FromBrowserContext(host->GetBrowserContext());
  }
  BrowserWindowInterface* bwi =
      GetLastActiveBrowserWindowInterfaceWithAnyProfile();
  return bwi ? bwi->GetProfile() : ProfileManager::GetLastUsedProfile();
}

Response TorHandler::GetStatus(
    std::unique_ptr<protocol::Tor::Status>* out_status) {
  *out_status = BuildStatus();
  return Response::Success();
}

void TorHandler::NewCircuitForSite(
    const std::string& target_id,
    std::unique_ptr<NewCircuitForSiteCallback> callback) {
  auto host = content::DevToolsAgentHost::GetForId(target_id);
  content::WebContents* contents = host ? host->GetWebContents() : nullptr;
  if (!contents) {
    callback->sendFailure(Response::InvalidParams("No page with given targetId"));
    return;
  }
  sumo_tor::NewTorConnectionForSite(
      contents, base::BindOnce(
                    [](std::unique_ptr<NewCircuitForSiteCallback> callback,
                       bool ok) {
                      if (!ok) {
                        callback->sendFailure(Response::ServerError(
                            "Not a connected Tor window on an http(s) page"));
                        return;
                      }
                      callback->sendSuccess(BuildStatus());
                    },
                    std::move(callback)));
}

Response TorHandler::GetOnionLocation(
    const std::string& target_id,
    std::optional<std::string>* out_onion_url) {
  auto host = content::DevToolsAgentHost::GetForId(target_id);
  content::WebContents* contents = host ? host->GetWebContents() : nullptr;
  if (!contents) {
    return Response::InvalidParams("No page with given targetId");
  }
  auto* helper =
      sumo_tor::SumoOnionLocationTabHelper::FromWebContents(contents);
  if (helper && helper->onion_url().is_valid()) {
    *out_onion_url = helper->onion_url().spec();
  }
  return Response::Success();
}

void TorHandler::OpenOnionLocation(
    const std::string& target_id,
    std::unique_ptr<OpenOnionLocationCallback> callback) {
  auto host = content::DevToolsAgentHost::GetForId(target_id);
  content::WebContents* contents = host ? host->GetWebContents() : nullptr;
  auto* helper =
      contents ? sumo_tor::SumoOnionLocationTabHelper::FromWebContents(contents)
               : nullptr;
  if (!helper || !helper->onion_url().is_valid()) {
    callback->sendFailure(
        Response::InvalidParams("The page does not specify an onion address"));
    return;
  }
  helper->Open(base::BindOnce(
      [](std::unique_ptr<OpenOnionLocationCallback> callback,
         content::WebContents* tab) {
        if (!tab) {
          callback->sendFailure(Response::ServerError(
              "Could not start Tor: " +
              sumo_tor::SumoTorLauncher::Get()->error()));
          return;
        }
        callback->sendSuccess(
            content::DevToolsAgentHost::GetOrCreateFor(tab)->GetId(),
            BuildStatus());
      },
      std::move(callback)));
}

void TorHandler::OpenWindow(std::optional<std::string> url,
                            std::optional<std::string> browser_context_id,
                            std::unique_ptr<OpenWindowCallback> callback) {
  GURL page;
  if (url) {
    page = GURL(*url);
    if (!page.is_valid()) {
      callback->sendFailure(Response::InvalidParams("Invalid url"));
      return;
    }
  }
  Profile* profile =
      browser_context_id
          ? DevToolsBrowserContextManager::GetInstance().GetProfileById(
                *browser_context_id)
          : GetDefaultProfile();
  if (!profile) {
    callback->sendFailure(Response::InvalidParams("No browser profile"));
    return;
  }
  sumo_tor::OpenTorWindow(
      profile, page,
      base::BindOnce(&TorHandler::OnWindowOpened, weak_factory_.GetWeakPtr(),
                     std::move(callback)));
}

void TorHandler::OnWindowOpened(std::unique_ptr<OpenWindowCallback> callback,
                                content::WebContents* contents) {
  if (!contents) {
    callback->sendFailure(Response::ServerError(
        "Could not start Tor: " + sumo_tor::SumoTorLauncher::Get()->error()));
    return;
  }
  callback->sendSuccess(
      content::DevToolsAgentHost::GetOrCreateFor(contents)->GetId(),
      BuildStatus());
}
