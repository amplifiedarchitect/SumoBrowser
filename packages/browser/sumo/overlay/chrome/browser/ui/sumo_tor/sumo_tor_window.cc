// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_tor/sumo_tor_window.h"

#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/app/vector_icons/vector_icons.h"
#include "chrome/browser/infobars/confirm_infobar_creation_allowlist.h"
#include "chrome/browser/infobars/confirm_infobar_creator.h"
#include "chrome/browser/infobars/simple_alert_infobar_creator.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_tor/sumo_tor_launcher.h"
#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/infobars/content/content_infobar_manager.h"
#include "components/infobars/core/confirm_infobar_delegate.h"
#include "components/infobars/core/infobar.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "ui/base/page_transition_types.h"
#include "url/gurl.h"

namespace sumo_tor {

namespace {

using infobars::InfoBarDelegate;

void RemoveStatus(infobars::ContentInfoBarManager* manager) {
  for (infobars::InfoBar* infobar : manager->infobars()) {
    if (infobar->delegate()->GetIdentifier() ==
        InfoBarDelegate::SUMO_TOR_STATUS_INFOBAR_DELEGATE) {
      manager->RemoveInfoBar(infobar);
      return;
    }
  }
}

void ShowStatus(content::WebContents* contents,
                const std::u16string& text,
                bool auto_expire,
                bool animate) {
  auto* manager = infobars::ContentInfoBarManager::FromWebContents(contents);
  if (!manager) {
    return;
  }
  RemoveStatus(manager);
  CreateSimpleAlertInfoBar(ConfirmInfoBarCreationAllowlist::GetPassKeyForSumo(),
                           manager,
                           InfoBarDelegate::SUMO_TOR_STATUS_INFOBAR_DELEGATE,
                           &kSumoTorIcon, text, auto_expire,
                           animate, /*closeable=*/true);
}

// Tor's connection progress in a Tor window's first tab, until connected; then
// it loads the page the window was opened for. (A page requested earlier
// could time out: Chromium gives a SOCKS connection 30 s, a first Tor start
// can take longer.)
class TorStatusInfoBar
    : public content::WebContentsUserData<TorStatusInfoBar>,
      public SumoTorLauncher::Observer {
 public:
  ~TorStatusInfoBar() override = default;

  void Update() {
    SumoTorLauncher* tor = SumoTorLauncher::Get();
    switch (tor->state()) {
      case SumoTorLauncher::State::kStarting:
      case SumoTorLauncher::State::kBootstrapping:
        if (tor->progress() != shown_progress_) {
          ShowStatus(&GetWebContents(),
                     u"Connecting to Tor… " +
                         base::NumberToString16(tor->progress()) + u"%" +
                         (tor->progress_summary().empty()
                              ? std::u16string()
                              : u" (" +
                                    base::UTF8ToUTF16(tor->progress_summary()) +
                                    u")"),
                     /*auto_expire=*/false,
                     /*animate=*/shown_progress_ < 0);
          shown_progress_ = tor->progress();
        }
        return;
      case SumoTorLauncher::State::kReady:
        ShowStatus(&GetWebContents(), u"Connected to Tor",
                   /*auto_expire=*/true, /*animate=*/false);
        if (pending_url_.is_valid()) {
          GetWebContents().GetController().LoadURL(
              pending_url_, content::Referrer(),
              ui::PAGE_TRANSITION_AUTO_TOPLEVEL, std::string());
        }
        break;
      case SumoTorLauncher::State::kFailed:
        ShowStatus(&GetWebContents(),
                   u"Could not connect to Tor: " + base::UTF8ToUTF16(tor->error()),
                   /*auto_expire=*/false, /*animate=*/false);
        break;
      case SumoTorLauncher::State::kOff:
        break;
    }
    // Done: deletes this.
    GetWebContents().RemoveUserData(UserDataKey());
  }

 private:
  friend class content::WebContentsUserData<TorStatusInfoBar>;

  TorStatusInfoBar(content::WebContents* contents, const GURL& pending_url)
      : content::WebContentsUserData<TorStatusInfoBar>(*contents),
        pending_url_(pending_url) {
    observation_.Observe(SumoTorLauncher::Get());
  }

  // SumoTorLauncher::Observer:
  void OnTorStateChanged() override { Update(); }

  const GURL pending_url_;
  int shown_progress_ = -1;
  base::ScopedObservation<SumoTorLauncher, SumoTorLauncher::Observer>
      observation_{this};

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(TorStatusInfoBar);

void ShowStartFailure() {
  BrowserWindowInterface* bwi = GetLastActiveBrowserWindowInterfaceWithAnyProfile();
  content::WebContents* contents =
      bwi ? bwi->GetTabStripModel()->GetActiveWebContents() : nullptr;
  if (contents) {
    ShowStatus(contents,
               u"Could not start Tor: " +
                   base::UTF8ToUTF16(SumoTorLauncher::Get()->error()),
               /*auto_expire=*/true, /*animate=*/true);
  }
}

void OnSocksReady(base::WeakPtr<Profile> profile,
                  const GURL& url,
                  base::OnceCallback<void(content::WebContents*)> done,
                  bool ok) {
  if (!profile) {
    std::move(done).Run(nullptr);
    return;
  }
  if (!ok) {
    ShowStartFailure();
    std::move(done).Run(nullptr);
    return;
  }
  Profile* tor_profile = GetOrCreateTorProfile(profile.get());
  BrowserWindowInterface* bwi =
      tor_profile ? chrome::OpenEmptyWindow(
                        tor_profile, /*should_trigger_session_restore=*/false)
                  : nullptr;
  content::WebContents* contents =
      bwi ? bwi->GetTabStripModel()->GetActiveWebContents() : nullptr;
  if (!contents) {
    std::move(done).Run(nullptr);
    return;
  }
  if (SumoTorLauncher::Get()->state() == SumoTorLauncher::State::kReady) {
    if (url.is_valid()) {
      contents->GetController().LoadURL(url, content::Referrer(),
                                        ui::PAGE_TRANSITION_AUTO_TOPLEVEL,
                                        std::string());
    }
  } else {
    TorStatusInfoBar::CreateForWebContents(contents, url);
    TorStatusInfoBar::FromWebContents(contents)->Update();
  }
  std::move(done).Run(contents);
}

class OnionInfoBarDelegate : public ConfirmInfoBarDelegate {
 public:
  explicit OnionInfoBarDelegate(const GURL& url) : url_(url) {}
  OnionInfoBarDelegate(const OnionInfoBarDelegate&) = delete;
  OnionInfoBarDelegate& operator=(const OnionInfoBarDelegate&) = delete;
  ~OnionInfoBarDelegate() override = default;

  // ConfirmInfoBarDelegate:
  InfoBarIdentifier GetIdentifier() const override {
    return SUMO_ONION_INFOBAR_DELEGATE;
  }
  const gfx::VectorIcon& GetVectorIcon() const override {
    return kSumoTorIcon;
  }
  std::u16string GetMessageText() const override {
    return u"This is an onion site. It opens in a Tor window.";
  }
  int GetButtons() const override { return BUTTON_OK; }
  std::u16string GetButtonLabel(InfoBarButton button) const override {
    return u"Open in Tor window";
  }
  bool EqualsDelegate(infobars::InfoBarDelegate* delegate) const override {
    return delegate->GetIdentifier() == GetIdentifier();
  }
  bool Accept() override {
    content::WebContents* contents =
        infobars::ContentInfoBarManager::WebContentsFromInfoBar(infobar());
    if (contents) {
      OpenTorWindow(
          Profile::FromBrowserContext(contents->GetBrowserContext()), url_);
    }
    return true;
  }

 private:
  const GURL url_;
};

}  // namespace

void OpenTorWindow(Profile* profile,
                   const GURL& url,
                   base::OnceCallback<void(content::WebContents*)> done) {
  if (!done) {
    done = base::DoNothing();
  }
  SumoTorLauncher::Get()->Start(base::BindOnce(
      &OnSocksReady, profile->GetOriginalProfile()->GetWeakPtr(), url,
      std::move(done)));
}

void NewTorConnectionForSite(content::WebContents* contents,
                             base::OnceCallback<void(bool)> done) {
  if (!done) {
    done = base::DoNothing();
  }
  Profile* profile = Profile::FromBrowserContext(contents->GetBrowserContext());
  const std::string site = TorCircuitSite(contents->GetLastCommittedURL());
  if (!IsTorProfile(profile) || site.empty()) {
    std::move(done).Run(false);
    return;
  }
  SumoTorLauncher::Get()->NewCircuitForSite(
      site,
      base::BindOnce(
          [](base::WeakPtr<content::WebContents> contents,
             base::OnceCallback<void(bool)> done, bool ok) {
            if (!contents) {
              std::move(done).Run(false);
              return;
            }
            if (!ok) {
              ShowStatus(contents.get(),
                         u"Could not start a new Tor connection for this site",
                         /*auto_expire=*/true, /*animate=*/true);
              std::move(done).Run(false);
              return;
            }
            // tor closed the site's circuits, and with them every stream (so
            // every socket) the site had; idle pooled connections are dropped
            // too, then the page reloads on a new circuit. Never
            // CloseAllConnections: it cut the other Tor tabs' loads and
            // videos mid-stream, and each press made every tab start over at
            // once ("it only gets worse").
            contents->GetBrowserContext()
                ->GetDefaultStoragePartition()
                ->GetNetworkContext()
                ->CloseIdleConnections(base::BindOnce(
                    [](base::WeakPtr<content::WebContents> contents,
                       base::OnceCallback<void(bool)> done) {
                      if (contents) {
                        contents->GetController().Reload(
                            content::ReloadType::BYPASSING_CACHE,
                            /*check_for_repost=*/true);
                      }
                      std::move(done).Run(!!contents);
                    },
                    contents, std::move(done)));
          },
          contents->GetWeakPtr(), std::move(done)));
}

void OfferOnionInTorWindow(content::WebContents* contents, const GURL& url) {
  auto* manager = infobars::ContentInfoBarManager::FromWebContents(contents);
  if (!manager) {
    return;
  }
  manager->AddInfoBar(
      CreateConfirmInfoBar(ConfirmInfoBarCreationAllowlist::GetPassKeyForSumo(),
                           std::make_unique<OnionInfoBarDelegate>(url)),
      /*replace_existing=*/true);
}

}  // namespace sumo_tor
