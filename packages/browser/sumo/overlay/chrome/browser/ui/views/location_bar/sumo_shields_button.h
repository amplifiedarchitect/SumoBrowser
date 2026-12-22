// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Sumo Shields button at the right end of the address bar: the wrestler,
// with the number of ads and trackers blocked on the page; grey when Shields
// are off for the site. Clicking it opens SumoShieldsBubbleView, which turns
// Shields on or off for the site. Shown on http(s) pages; hidden while the user
// types in the omnibox, like the page action icons.

#ifndef CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_SHIELDS_BUTTON_H_
#define CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_SHIELDS_BUTTON_H_

#include <string>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "chrome/browser/sumo_shields/sumo_shields_tab_helper.h"
#include "components/prefs/pref_change_registrar.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/interaction/element_identifier.h"
#include "ui/views/controls/button/label_button.h"
#include "ui/views/view_tracker.h"

class BrowserWindowInterface;

namespace content {
class WebContents;
}

class SumoShieldsButton : public views::LabelButton,
                          public sumo_shields::SumoShieldsTabHelper::Observer {
  METADATA_HEADER(SumoShieldsButton, views::LabelButton)

 public:
  DECLARE_CLASS_ELEMENT_IDENTIFIER_VALUE(kElementId);

  explicit SumoShieldsButton(BrowserWindowInterface* browser);
  SumoShieldsButton(const SumoShieldsButton&) = delete;
  SumoShieldsButton& operator=(const SumoShieldsButton&) = delete;
  ~SumoShieldsButton() override;

  // Follows the active tab. `hide` is true while the user edits the omnibox.
  // Called from LocationBarView::Update().
  void Update(content::WebContents* contents, bool hide);

  // Whether Shields block on the active tab's page.
  bool IsShieldsOnForPage() const;

  // views::LabelButton:
  std::u16string GetRenderedTooltipText(const gfx::Point& p) const override;
  void OnThemeChanged() override;

 private:
  // sumo_shields::SumoShieldsTabHelper::Observer:
  void OnShieldsTabStateChanged() override;
  void OnShieldsTabHelperDestroying() override;

  void ButtonPressed();
  // Redraws the icon and badge and recomputes visibility.
  void Refresh();
  int BlockedCount() const;
  std::string PageHost() const;

  const raw_ptr<BrowserWindowInterface> browser_;
  base::WeakPtr<content::WebContents> web_contents_;
  base::ScopedObservation<sumo_shields::SumoShieldsTabHelper,
                          sumo_shields::SumoShieldsTabHelper::Observer>
      tab_observation_{this};
  // The global switch and the per-site list: redraw when either changes.
  PrefChangeRegistrar pref_registrar_;
  bool hidden_for_edit_ = false;
  views::ViewTracker bubble_tracker_;

  base::WeakPtrFactory<SumoShieldsButton> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_SHIELDS_BUTTON_H_
