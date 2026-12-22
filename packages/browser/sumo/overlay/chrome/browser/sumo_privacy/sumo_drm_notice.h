// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The DRM notice: Widevine (the CDM Netflix, Spotify, Disney+ and others need)
// reaches Sumo only through the component updater, which Sumo keeps off until the
// user turns on "Google component updates" (Settings > Advanced). When a page asks
// for Widevine while that switch is off, the tab shows an infobar that says why the
// video does not play and opens the setting in a new tab.

#ifndef CHROME_BROWSER_SUMO_PRIVACY_SUMO_DRM_NOTICE_H_
#define CHROME_BROWSER_SUMO_PRIVACY_SUMO_DRM_NOTICE_H_

#include "chrome/common/sumo_privacy/sumo_drm_notice.mojom.h"
#include "content/public/browser/global_routing_id.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"

namespace content {
class RenderFrameHost;
class WebContents;
}  // namespace content

namespace sumo_privacy {

// The notice text and the setting it names, exactly as Settings > Advanced shows
// it (packages/agent/apps/app/screens/advanced-settings).
inline constexpr char16_t kDrmNoticeText[] =
    u"This video requires DRM (Google component updates), which is off by "
    u"default to protect your privacy. To watch, turn it on in Settings > "
    u"Advanced.";
inline constexpr char16_t kDrmNoticeButton[] = u"Open Settings";

// Settings > Advanced in the agent app, scrolled to the switch.
inline constexpr char kComponentUpdatesSettingPath[] =
    "/app.html#/settings/advanced?highlight=google-component-updates";

// Test hook: accept the notice as soon as it shows (opens the setting tab), so a
// headless run can prove the button works. No effect otherwise.
inline constexpr char kDrmNoticeTestAcceptSwitch[] =
    "sumo-drm-notice-test-accept";

// Shows the notice in `web_contents` unless the switch is on or the tab already
// shows it. UI thread.
void ShowDrmNotice(content::WebContents* web_contents);

// mojom::SumoDrmNotice, bound per frame (chrome_browser_interface_binders.cc).
class SumoDrmNoticeHost : public mojom::SumoDrmNotice {
 public:
  explicit SumoDrmNoticeHost(content::GlobalRenderFrameHostId frame_id);
  SumoDrmNoticeHost(const SumoDrmNoticeHost&) = delete;
  SumoDrmNoticeHost& operator=(const SumoDrmNoticeHost&) = delete;
  ~SumoDrmNoticeHost() override;

  static void Bind(content::RenderFrameHost* frame_host,
                   mojo::PendingReceiver<mojom::SumoDrmNotice> receiver);

  // mojom::SumoDrmNotice:
  void WidevineUnavailable() override;

 private:
  const content::GlobalRenderFrameHostId frame_id_;
};

}  // namespace sumo_privacy

#endif  // CHROME_BROWSER_SUMO_PRIVACY_SUMO_DRM_NOTICE_H_
