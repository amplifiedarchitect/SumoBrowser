// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The panel the Sumo Shields button opens: the site, a "Shields for this site"
// switch (remembered per site; the page reloads so it applies at once), what
// was blocked on the page, a switch for each kind of protection (trackers &
// ads, fingerprinting, third-party cookies, HTTPS upgrade; greyed while
// Shields are off for the site), and a link to the defaults in Settings.

#ifndef CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_SHIELDS_BUBBLE_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_SHIELDS_BUBBLE_VIEW_H_

#include <array>
#include <string>

#include "base/memory/raw_ptr.h"
#include "base/scoped_observation.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
#include "chrome/browser/sumo_shields/sumo_shields_tab_helper.h"
#include "chrome/browser/ui/views/location_bar/location_bar_bubble_delegate_view.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/controls/button/button.h"

namespace content {
class WebContents;
}

namespace views {
class Label;
class ToggleButton;
}  // namespace views

class SumoShieldsBubbleView
    : public LocationBarBubbleDelegateView,
      public sumo_shields::SumoShieldsTabHelper::Observer {
  METADATA_HEADER(SumoShieldsBubbleView, LocationBarBubbleDelegateView)

 public:
  // Creates and shows the bubble anchored to `anchor`; returns it.
  static SumoShieldsBubbleView* Show(views::View* anchor,
                                     content::WebContents* web_contents);

  SumoShieldsBubbleView(views::View* anchor,
                        content::WebContents* web_contents);
  SumoShieldsBubbleView(const SumoShieldsBubbleView&) = delete;
  SumoShieldsBubbleView& operator=(const SumoShieldsBubbleView&) = delete;
  ~SumoShieldsBubbleView() override;

 private:
  // sumo_shields::SumoShieldsTabHelper::Observer:
  void OnShieldsTabStateChanged() override;
  void OnShieldsTabHelperDestroying() override;

  void OnToggled();
  void OnCategoryToggled(sumo_shields::Category category);
  // A row with `text` at the left and a switch at the right.
  views::ToggleButton* AddSwitchRow(const std::u16string& text,
                                    views::Button::PressedCallback callback);
  void ReloadPage();
  void OpenSettings();
  bool IsOn() const;
  void UpdateState();

  const std::string host_;
  raw_ptr<views::ToggleButton> toggle_ = nullptr;
  // In the order of kCategories (the .cc).
  std::array<raw_ptr<views::ToggleButton>, 4> category_toggles_{};
  raw_ptr<views::Label> count_label_ = nullptr;
  raw_ptr<views::Label> status_label_ = nullptr;
  base::ScopedObservation<sumo_shields::SumoShieldsTabHelper,
                          sumo_shields::SumoShieldsTabHelper::Observer>
      tab_observation_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_SHIELDS_BUBBLE_VIEW_H_
