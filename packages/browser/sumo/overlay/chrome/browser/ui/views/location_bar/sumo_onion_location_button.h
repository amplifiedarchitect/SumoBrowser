// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_ONION_LOCATION_BUTTON_H_
#define CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_ONION_LOCATION_BUTTON_H_

#include <string>

#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "chrome/browser/ui/sumo_tor/sumo_onion_location_tab_helper.h"
#include "ui/base/interaction/element_identifier.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/views/controls/button/label_button.h"

namespace content {
class WebContents;
}

// "Open in Tor" in the address bar, shown while the page names its .onion
// address (SumoOnionLocationTabHelper). Clicking opens that address in a Tor
// window, or, in a Tor window, takes the tab there.
class SumoOnionLocationButton
    : public views::LabelButton,
      public sumo_tor::SumoOnionLocationTabHelper::Observer {
  METADATA_HEADER(SumoOnionLocationButton, views::LabelButton)

 public:
  DECLARE_CLASS_ELEMENT_IDENTIFIER_VALUE(kElementId);

  SumoOnionLocationButton();
  SumoOnionLocationButton(const SumoOnionLocationButton&) = delete;
  SumoOnionLocationButton& operator=(const SumoOnionLocationButton&) = delete;
  ~SumoOnionLocationButton() override;

  // Follows the active tab. `hide` is true while the user edits the omnibox.
  // Called from LocationBarView::Update().
  void Update(content::WebContents* contents, bool hide);

  // views::LabelButton:
  std::u16string GetRenderedTooltipText(const gfx::Point& p) const override;
  void OnThemeChanged() override;

 private:
  // sumo_tor::SumoOnionLocationTabHelper::Observer:
  void OnOnionLocationChanged() override;
  void OnOnionLocationTabHelperDestroying() override;

  void ButtonPressed();
  void Refresh();
  const GURL& OnionUrl() const;

  base::WeakPtr<content::WebContents> web_contents_;
  base::ScopedObservation<sumo_tor::SumoOnionLocationTabHelper,
                          sumo_tor::SumoOnionLocationTabHelper::Observer>
      tab_observation_{this};
  bool hidden_for_edit_ = false;

  base::WeakPtrFactory<SumoOnionLocationButton> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_VIEWS_LOCATION_BAR_SUMO_ONION_LOCATION_BUTTON_H_
