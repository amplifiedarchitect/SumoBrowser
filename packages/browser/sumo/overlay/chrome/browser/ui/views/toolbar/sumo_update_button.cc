// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/views/toolbar/sumo_update_button.h"

#include <string>

#include "base/functional/bind.h"
#include "chrome/browser/ui/browser_window.h"
#include "chrome/browser/ui/chrome_pages.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/color/color_provider.h"
#include "ui/views/accessibility/view_accessibility.h"

using sumo_update::BrowserUpdater;

SumoUpdateButton::SumoUpdateButton(BrowserWindowInterface* browser)
    : ToolbarButton(base::BindRepeating(&SumoUpdateButton::OnPressed,
                                        base::Unretained(this))),
      browser_(browser) {
  updater_observation_.Observe(&BrowserUpdater::GetInstance());
  upgrade_observation_.Observe(UpgradeDetector::GetInstance());
  SetVisible(false);
}

SumoUpdateButton::~SumoUpdateButton() = default;

void SumoUpdateButton::OnThemeChanged() {
  ToolbarButton::OnThemeChanged();
  Update();
}

std::optional<SkColor> SumoUpdateButton::GetHighlightTextColor() const {
  return GetColorProvider()->GetColor(kColorAppMenuExpandedForegroundPrimary);
}

bool SumoUpdateButton::ShouldPaintBorder() const {
  return false;
}

bool SumoUpdateButton::ShouldBlendHighlightColor() const {
  return false;
}

void SumoUpdateButton::OnBrowserUpdaterChanged() {
  Update();
}

void SumoUpdateButton::OnUpgradeRecommended() {
  Update();
}

bool SumoUpdateButton::IsReady() const {
  return BrowserUpdater::GetInstance().state() ==
             BrowserUpdater::State::kReady ||
         UpgradeDetector::GetInstance()->notify_upgrade();
}

void SumoUpdateButton::OnPressed() {
  if (IsReady()) {
    BrowserWindow::FromBrowser(browser_)->ShowUpdateChromeDialog();
  } else {
    chrome::ShowAboutChrome(browser_);
  }
}

void SumoUpdateButton::Update() {
  const BrowserUpdater& updater = BrowserUpdater::GetInstance();
  std::u16string text;
  if (IsReady()) {
    text = u"Restart to update";
  } else if (updater.update() &&
             updater.state() != BrowserUpdater::State::kDownloading &&
             updater.state() != BrowserUpdater::State::kInstalling) {
    text = u"Update available";
  }
  SetVisible(!text.empty());
  if (text.empty() || !GetColorProvider()) {
    return;
  }
  SetHighlight(text,
               GetColorProvider()->GetColor(kColorAppMenuHighlightPrimary));
  SetTooltipText(text);
  GetViewAccessibility().SetName(text);
}

BEGIN_METADATA(SumoUpdateButton)
END_METADATA
