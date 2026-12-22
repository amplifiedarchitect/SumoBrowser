// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/views/location_bar/sumo_onion_location_button.h"

#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/app/vector_icons/vector_icons.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "chrome/browser/ui/views/location_bar/location_bar_util.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkColor.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/geometry/insets.h"
#include "ui/views/background.h"
#include "ui/views/border.h"
#include "ui/views/view_class_properties.h"
#include "url/gurl.h"

DEFINE_CLASS_ELEMENT_IDENTIFIER_VALUE(SumoOnionLocationButton, kElementId);

namespace {

constexpr int kIconSize = 16;
constexpr int kHeight = 24;

}  // namespace

SumoOnionLocationButton::SumoOnionLocationButton()
    : LabelButton(base::BindRepeating(&SumoOnionLocationButton::ButtonPressed,
                                      base::Unretained(this)),
                  u"Open in Tor") {
  SetAccessibleName(u"Open this site's onion address in a Tor window");
  SetProperty(views::kElementIdentifierKey, kElementId);
  SetImageLabelSpacing(4);
  SetBorder(views::CreateEmptyBorder(gfx::Insets::VH(0, 8)));
  SetMinSize(gfx::Size(0, kHeight));
  SetVisible(false);
}

SumoOnionLocationButton::~SumoOnionLocationButton() = default;

void SumoOnionLocationButton::Update(content::WebContents* contents,
                                     bool hide) {
  hidden_for_edit_ = hide;
  if (contents != web_contents_.get()) {
    tab_observation_.Reset();
    web_contents_ = contents ? contents->GetWeakPtr()
                             : base::WeakPtr<content::WebContents>();
    if (auto* helper =
            contents ? sumo_tor::SumoOnionLocationTabHelper::FromWebContents(
                           contents)
                     : nullptr) {
      tab_observation_.Observe(helper);
    }
  }
  Refresh();
}

const GURL& SumoOnionLocationButton::OnionUrl() const {
  static const base::NoDestructor<GURL> kNone;
  if (!web_contents_) {
    return *kNone;
  }
  const auto* helper = sumo_tor::SumoOnionLocationTabHelper::FromWebContents(
      web_contents_.get());
  return helper ? helper->onion_url() : *kNone;
}

void SumoOnionLocationButton::Refresh() {
  // A tab whose helper came after Update() (its first navigation): observe it.
  if (web_contents_ && !tab_observation_.IsObserving()) {
    if (auto* helper = sumo_tor::SumoOnionLocationTabHelper::FromWebContents(
            web_contents_.get())) {
      tab_observation_.Observe(helper);
    }
  }
  const bool show = !hidden_for_edit_ && OnionUrl().is_valid();
  if (show != GetVisible()) {
    SetVisible(show);
    PreferredSizeChanged();
  }
  TooltipTextChanged();
}

std::u16string SumoOnionLocationButton::GetRenderedTooltipText(
    const gfx::Point& p) const {
  return u"This site has an onion address: " +
         base::UTF8ToUTF16(OnionUrl().host()) +
         u". Open it in a Tor window.";
}

void SumoOnionLocationButton::OnThemeChanged() {
  LabelButton::OnThemeChanged();
  // Sumo blue, like the Shields and Chat buttons: #2E6DDF on a light address
  // bar, its light step #5A9AFE on a dark one (dark mode, Tor windows), on a
  // faint pill of the same blue.
  const bool dark =
      color_utils::IsDark(
          GetColorProvider()->GetColor(kColorLocationBarBackground));
  const SkColor blue =
      dark ? SkColorSetRGB(0x5A, 0x9A, 0xFE) : SkColorSetRGB(0x2E, 0x6D, 0xDF);
  SetImageModel(views::Button::STATE_NORMAL,
                ui::ImageModel::FromVectorIcon(kSumoTorIcon, blue, kIconSize));
  SetEnabledTextColors(blue);
  SetBackground(
      views::CreateRoundedRectBackground(SkColorSetA(blue, 0x24), kHeight / 2));
  SetHasInkDropActionOnClick(true);
  ConfigureInkDropForRefresh2023(this, kColorOmniboxIconHover,
                                 kColorOmniboxIconPressed);
}

void SumoOnionLocationButton::OnOnionLocationChanged() {
  Refresh();
}

void SumoOnionLocationButton::OnOnionLocationTabHelperDestroying() {
  tab_observation_.Reset();
  web_contents_ = nullptr;
}

void SumoOnionLocationButton::ButtonPressed() {
  if (!web_contents_) {
    return;
  }
  if (auto* helper = sumo_tor::SumoOnionLocationTabHelper::FromWebContents(
          web_contents_.get())) {
    helper->Open();
  }
}

BEGIN_METADATA(SumoOnionLocationButton)
END_METADATA
