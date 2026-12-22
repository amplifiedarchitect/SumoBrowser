// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_tor/sumo_onion_location_tab_helper.h"

#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/string_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
#include "chrome/browser/ui/sumo_tor/sumo_tor_window.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "net/http/http_response_headers.h"
#include "ui/base/page_transition_types.h"

namespace sumo_tor {

namespace {

bool IsOnionHost(std::string_view host) {
  return host == "onion" || host.ends_with(".onion");
}

// Reads the page's `<meta http-equiv="onion-location">` in Chrome's internal
// isolated world (the page cannot see or change it).
constexpr char16_t kReadMetaScript[] =
    u"(() => { const m = document.querySelector("
    u"'meta[http-equiv=\"onion-location\" i]'); "
    u"return m ? (m.getAttribute('content') || '') : ''; })()";

}  // namespace

SumoOnionLocationTabHelper::SumoOnionLocationTabHelper(
    content::WebContents* contents)
    : content::WebContentsObserver(contents),
      content::WebContentsUserData<SumoOnionLocationTabHelper>(*contents) {}

SumoOnionLocationTabHelper::~SumoOnionLocationTabHelper() {
  for (Observer& observer : observers_) {
    observer.OnOnionLocationTabHelperDestroying();
  }
}

// static
GURL SumoOnionLocationTabHelper::ValidOnionLocation(const GURL& page,
                                                    std::string_view value) {
  if (!page.SchemeIs(url::kHttpsScheme) || IsOnionHost(page.host())) {
    return GURL();
  }
  const GURL onion(base::TrimWhitespaceASCII(value, base::TRIM_ALL));
  if (!onion.is_valid() || !onion.SchemeIsHTTPOrHTTPS() ||
      !IsOnionHost(onion.host())) {
    return GURL();
  }
  return onion;
}

void SumoOnionLocationTabHelper::DidFinishNavigation(
    content::NavigationHandle* handle) {
  if (!handle->IsInPrimaryMainFrame() || !handle->HasCommitted() ||
      handle->IsSameDocument()) {
    return;
  }
  ++document_;
  page_url_ = handle->GetURL();
  GURL onion;
  if (const net::HttpResponseHeaders* headers = handle->GetResponseHeaders()) {
    if (std::optional<std::string> value =
            headers->GetNormalizedHeader("onion-location")) {
      onion = ValidOnionLocation(page_url_, *value);
    }
  }
  Set(std::move(onion));
}

void SumoOnionLocationTabHelper::DOMContentLoaded(
    content::RenderFrameHost* frame) {
  if (!frame->IsInPrimaryMainFrame() || onion_url_.is_valid() ||
      !page_url_.SchemeIs(url::kHttpsScheme)) {
    return;
  }
  frame->ExecuteJavaScriptInIsolatedWorld(
      kReadMetaScript,
      base::BindOnce(&SumoOnionLocationTabHelper::OnMetaRead,
                     weak_factory_.GetWeakPtr(), document_),
      ISOLATED_WORLD_ID_CHROME_INTERNAL);
}

void SumoOnionLocationTabHelper::OnMetaRead(int document, base::Value value) {
  if (document != document_ || !value.is_string() || onion_url_.is_valid()) {
    return;
  }
  Set(ValidOnionLocation(page_url_, value.GetString()));
}

void SumoOnionLocationTabHelper::Set(GURL onion_url) {
  if (onion_url == onion_url_) {
    return;
  }
  onion_url_ = std::move(onion_url);
  for (Observer& observer : observers_) {
    observer.OnOnionLocationChanged();
  }
}

void SumoOnionLocationTabHelper::Open(
    base::OnceCallback<void(content::WebContents*)> done) {
  if (!onion_url_.is_valid()) {
    if (done) {
      std::move(done).Run(nullptr);
    }
    return;
  }
  Profile* profile =
      Profile::FromBrowserContext(web_contents()->GetBrowserContext());
  if (IsTorProfile(profile)) {
    web_contents()->GetController().LoadURL(
        onion_url_, content::Referrer(), ui::PAGE_TRANSITION_LINK,
        std::string());
    if (done) {
      std::move(done).Run(web_contents());
    }
    return;
  }
  OpenTorWindow(profile->GetOriginalProfile(), onion_url_, std::move(done));
}

void SumoOnionLocationTabHelper::AddObserver(Observer* observer) {
  observers_.AddObserver(observer);
}

void SumoOnionLocationTabHelper::RemoveObserver(Observer* observer) {
  observers_.RemoveObserver(observer);
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(SumoOnionLocationTabHelper);

}  // namespace sumo_tor
