// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_privacy/sumo_drm_notice.h"

#include <memory>
#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/logging.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/sumo/core/sumo_constants.h"
#include "chrome/browser/infobars/confirm_infobar_creation_allowlist.h"
#include "chrome/browser/infobars/confirm_infobar_creator.h"
#include "components/component_updater/pref_names.h"
#include "components/infobars/content/content_infobar_manager.h"
#include "components/infobars/core/confirm_infobar_delegate.h"
#include "components/infobars/core/infobar.h"
#include "components/prefs/pref_service.h"
#include "components/vector_icons/vector_icons.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "url/gurl.h"

namespace sumo_privacy {

namespace {

GURL ComponentUpdatesSettingUrl() {
  return GURL(std::string("chrome-extension://") + sumo::kAgentExtensionId +
              kComponentUpdatesSettingPath);
}

bool ComponentUpdatesEnabled() {
  PrefService* local_state = g_browser_process->local_state();
  return local_state &&
         local_state->FindPreference(
             prefs::kSumoComponentUpdatesEnabled) &&
         local_state->GetBoolean(
             prefs::kSumoComponentUpdatesEnabled);
}

class DrmNoticeInfoBarDelegate : public ConfirmInfoBarDelegate {
 public:
  DrmNoticeInfoBarDelegate() = default;
  DrmNoticeInfoBarDelegate(const DrmNoticeInfoBarDelegate&) = delete;
  DrmNoticeInfoBarDelegate& operator=(const DrmNoticeInfoBarDelegate&) = delete;
  ~DrmNoticeInfoBarDelegate() override = default;

  // ConfirmInfoBarDelegate:
  InfoBarIdentifier GetIdentifier() const override {
    return SUMO_DRM_NOTICE_INFOBAR_DELEGATE;
  }
  const gfx::VectorIcon& GetVectorIcon() const override {
    return vector_icons::kLockIcon;
  }
  std::u16string GetMessageText() const override { return kDrmNoticeText; }
  int GetButtons() const override { return BUTTON_OK; }
  std::u16string GetButtonLabel(InfoBarButton button) const override {
    return kDrmNoticeButton;
  }
  bool EqualsDelegate(infobars::InfoBarDelegate* delegate) const override {
    return delegate->GetIdentifier() == GetIdentifier();
  }
  // Also gone after a reload: the user may have turned the switch on.
  bool ShouldExpire(const NavigationDetails& details) const override {
    return details.is_navigation_to_different_page || details.is_reload;
  }
  bool Accept() override {
    content::WebContents* web_contents =
        infobars::ContentInfoBarManager::WebContentsFromInfoBar(infobar());
    if (web_contents) {
      web_contents->OpenURL(
          content::OpenURLParams(ComponentUpdatesSettingUrl(),
                                 content::Referrer(),
                                 WindowOpenDisposition::kNewForegroundTab,
                                 ui::PAGE_TRANSITION_AUTO_TOPLEVEL,
                                 /*is_renderer_initiated=*/false),
          /*navigation_handle_callback=*/{});
      LOG(WARNING) << "sumo_drm: notice accepted, opened "
                   << ComponentUpdatesSettingUrl().spec();
    }
    return true;
  }
};

}  // namespace

void ShowDrmNotice(content::WebContents* web_contents) {
  if (!web_contents || ComponentUpdatesEnabled()) {
    return;
  }
  auto* manager = infobars::ContentInfoBarManager::FromWebContents(web_contents);
  if (!manager) {
    return;  // not a tab (e.g. an extension background page)
  }
  infobars::InfoBar* infobar = manager->AddInfoBar(
      CreateConfirmInfoBar(ConfirmInfoBarCreationAllowlist::GetPassKeyForSumo(),
                           std::make_unique<DrmNoticeInfoBarDelegate>()));
  if (!infobar) {
    return;  // this tab already shows it
  }
  LOG(WARNING) << "sumo_drm: notice shown for "
               << web_contents->GetLastCommittedURL().spec();
  if (base::CommandLine::ForCurrentProcess()->HasSwitch(
          kDrmNoticeTestAcceptSwitch)) {
    ConfirmInfoBarDelegate* delegate =
        infobar->delegate()->AsConfirmInfoBarDelegate();
    if (delegate && delegate->Accept()) {
      infobar->RemoveSelf();
    }
  }
}

SumoDrmNoticeHost::SumoDrmNoticeHost(content::GlobalRenderFrameHostId frame_id)
    : frame_id_(frame_id) {}

SumoDrmNoticeHost::~SumoDrmNoticeHost() = default;

// static
void SumoDrmNoticeHost::Bind(
    content::RenderFrameHost* frame_host,
    mojo::PendingReceiver<mojom::SumoDrmNotice> receiver) {
  mojo::MakeSelfOwnedReceiver(
      std::make_unique<SumoDrmNoticeHost>(frame_host->GetGlobalId()),
      std::move(receiver));
}

void SumoDrmNoticeHost::WidevineUnavailable() {
  content::RenderFrameHost* frame = content::RenderFrameHost::FromID(frame_id_);
  if (!frame) {
    return;
  }
  ShowDrmNotice(content::WebContents::FromRenderFrameHost(frame));
}

}  // namespace sumo_privacy
