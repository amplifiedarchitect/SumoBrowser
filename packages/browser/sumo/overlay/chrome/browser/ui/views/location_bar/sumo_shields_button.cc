// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/views/location_bar/sumo_shields_button.h"

#include <algorithm>
#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/color/chrome_color_id.h"
#include "chrome/browser/ui/views/location_bar/location_bar_util.h"
#include "chrome/browser/ui/views/location_bar/sumo_shields_bubble_view.h"
#include "cc/paint/paint_flags.h"
#include "chrome/grit/theme_resources.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkColor.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/core/SkPathBuilder.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/base/resource/resource_bundle.h"
#include "ui/color/color_provider.h"
#include "ui/gfx/canvas.h"
#include "ui/gfx/color_utils.h"
#include "ui/gfx/image/canvas_image_source.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/gfx/image/image_skia_operations.h"
#include "ui/gfx/text_constants.h"
#include "ui/views/controls/button/button_controller.h"
#include "ui/views/controls/button/label_button_border.h"
#include "ui/views/controls/button/menu_button_controller.h"
#include "ui/views/style/typography.h"
#include "ui/views/style/typography_provider.h"
#include "ui/views/view_class_properties.h"
#include "url/gurl.h"

DEFINE_CLASS_ELEMENT_IDENTIFIER_VALUE(SumoShieldsButton, kElementId);

namespace {

// The wrestler inside a shield (Shields must not look like the
// app icon) fills a 24 dip square of a 28 x 24 area; the count badge sits at
// the bottom right, partly over the icon, like an extension's badge.
constexpr int kIconSize = 24;
constexpr int kWrestlerSize = 14;
constexpr int kAreaWidth = 28;
constexpr int kAreaHeight = 24;
constexpr int kBadgeHeight = 13;
constexpr int kBadgePadding = 2;
constexpr int kBadgeMaxTextWidth = 23;
constexpr SkColor kBadgeBackground = SkColorSetRGB(0x5F, 0x63, 0x68);

// A heater shield (flat top, rounded shoulders, sides meeting in a point) in
// Sumo blue, faintly filled, with the wrestler standing inside it.
class ShieldedWrestlerSource : public gfx::CanvasImageSource {
 public:
  ShieldedWrestlerSource(gfx::ImageSkia wrestler, SkColor blue)
      : gfx::CanvasImageSource(gfx::Size(kIconSize, kIconSize)),
        wrestler_(std::move(wrestler)),
        blue_(blue) {}

  // gfx::CanvasImageSource:
  void Draw(gfx::Canvas* canvas) override {
    const float left = 3, right = 21, top = 1.5f, bottom = 22.5f;
    const float cx = (left + right) / 2, shoulder = top + 2, mid = 12.5f;
    SkPathBuilder shield;
    shield.moveTo(cx, top);
    shield.lineTo(right, shoulder);
    shield.lineTo(right, mid);
    shield.cubicTo(right, mid + 5.5f, cx + 4, bottom - 1.5f, cx, bottom);
    shield.cubicTo(cx - 4, bottom - 1.5f, left, mid + 5.5f, left, mid);
    shield.lineTo(left, shoulder);
    shield.close();
    const SkPath path = shield.detach();

    cc::PaintFlags fill;
    fill.setAntiAlias(true);
    fill.setStyle(cc::PaintFlags::kFill_Style);
    fill.setColor(SkColorSetA(blue_, 0x38));
    canvas->DrawPath(path, fill);
    cc::PaintFlags stroke = fill;
    stroke.setStyle(cc::PaintFlags::kStroke_Style);
    stroke.setStrokeWidth(1.25f);
    stroke.setStrokeJoin(cc::PaintFlags::kRound_Join);
    stroke.setColor(blue_);
    canvas->DrawPath(path, stroke);

    // Centered across; three rows above center so he sits in the middle of the
    // shield, feet clear of its outline.
    const int x = (kIconSize - kWrestlerSize) / 2;
    canvas->DrawImageInt(wrestler_, 0, 0, wrestler_.width(),
                         wrestler_.height(), x, x - 2, kWrestlerSize,
                         kWrestlerSize, /*filter=*/true);
  }

 private:
  const gfx::ImageSkia wrestler_;
  const SkColor blue_;
};

class ShieldsIconSource : public gfx::CanvasImageSource {
 public:
  ShieldsIconSource(gfx::ImageSkia icon, std::u16string badge)
      : gfx::CanvasImageSource(gfx::Size(kAreaWidth, kAreaHeight)),
        icon_(std::move(icon)),
        badge_(std::move(badge)) {}

  // gfx::CanvasImageSource:
  void Draw(gfx::Canvas* canvas) override {
    const int icon_x = (kAreaHeight - kIconSize) / 2;
    const int icon_y = (kAreaHeight - kIconSize) / 2;
    canvas->DrawImageInt(icon_, 0, 0, icon_.width(), icon_.height(), icon_x,
                         icon_y, kIconSize, kIconSize, /*filter=*/true);
    if (badge_.empty()) {
      return;
    }

    const gfx::FontList font = views::TypographyProvider::Get().GetFont(
        views::style::CONTEXT_BADGE, views::style::STYLE_SECONDARY);
    const int text_width = std::min(kBadgeMaxTextWidth,
                                    gfx::Canvas::GetStringWidth(badge_, font));
    const int badge_width =
        std::max(kBadgeHeight, text_width + 2 * kBadgePadding);
    const gfx::Rect badge(kAreaWidth - badge_width, kAreaHeight - kBadgeHeight,
                          badge_width, kBadgeHeight);

    cc::PaintFlags flags;
    flags.setStyle(cc::PaintFlags::kFill_Style);
    flags.setAntiAlias(true);
    // Clear a 1 dip ring around the badge so it reads against the icon.
    gfx::Rect cutout = badge;
    cutout.Inset(-1);
    cc::PaintFlags clear = flags;
    clear.setBlendMode(SkBlendMode::kClear);
    canvas->DrawRoundRect(cutout, kBadgeHeight / 2 + 1, clear);
    flags.setColor(kBadgeBackground);
    canvas->DrawRoundRect(badge, kBadgeHeight / 2, flags);
    canvas->DrawStringRectWithFlags(badge_, font, SK_ColorWHITE, badge,
                                    gfx::Canvas::TEXT_ALIGN_CENTER);
  }

 private:
  const gfx::ImageSkia icon_;
  const std::u16string badge_;
};

}  // namespace

SumoShieldsButton::SumoShieldsButton(BrowserWindowInterface* browser)
    : LabelButton(views::Button::PressedCallback(), std::u16string()),
      browser_(browser) {
  SetAccessibleName(u"Sumo Shields");
  SetHorizontalAlignment(gfx::ALIGN_CENTER);
  SetProperty(views::kElementIdentifierKey, kElementId);
  // Clicking while the bubble is open closes it.
  SetButtonController(std::make_unique<views::MenuButtonController>(
      this,
      base::BindRepeating(&SumoShieldsButton::ButtonPressed,
                          weak_factory_.GetWeakPtr()),
      std::make_unique<views::Button::DefaultButtonControllerDelegate>(this)));

  auto border = LabelButton::CreateDefaultBorder();
  border->set_insets(gfx::Insets());
  SetBorder(std::move(border));

  if (browser_ && browser_->GetProfile()) {
    pref_registrar_.Init(browser_->GetProfile()->GetPrefs());
    const auto refresh = base::BindRepeating(&SumoShieldsButton::Refresh,
                                             base::Unretained(this));
    pref_registrar_.Add(sumo_shields::kShieldsEnabledPref, refresh);
    pref_registrar_.Add(sumo_shields::kShieldsSitesPref, refresh);
  }
  SetVisible(false);
}

SumoShieldsButton::~SumoShieldsButton() = default;

void SumoShieldsButton::Update(content::WebContents* contents, bool hide) {
  hidden_for_edit_ = hide;
  if (contents != web_contents_.get()) {
    tab_observation_.Reset();
    web_contents_ = contents ? contents->GetWeakPtr()
                             : base::WeakPtr<content::WebContents>();
    if (contents) {
      sumo_shields::SumoShieldsTabHelper::CreateForWebContents(contents);
      tab_observation_.Observe(
          sumo_shields::SumoShieldsTabHelper::FromWebContents(contents));
    }
  }
  Refresh();
}

std::string SumoShieldsButton::PageHost() const {
  return web_contents_
             ? sumo_shields::SiteKeyForUrl(web_contents_->GetLastCommittedURL())
             : std::string();
}

bool SumoShieldsButton::IsShieldsOnForPage() const {
  if (!web_contents_) {
    return false;
  }
  const Profile* profile =
      Profile::FromBrowserContext(web_contents_->GetBrowserContext());
  return sumo_shields::IsShieldsOnForHost(profile->GetPrefs(), PageHost());
}

int SumoShieldsButton::BlockedCount() const {
  if (!web_contents_) {
    return 0;
  }
  const auto* helper =
      sumo_shields::SumoShieldsTabHelper::FromWebContents(web_contents_.get());
  return helper ? helper->blocked_count() : 0;
}

void SumoShieldsButton::Refresh() {
  const bool show = !hidden_for_edit_ && !PageHost().empty();
  if (show != GetVisible()) {
    SetVisible(show);
    PreferredSizeChanged();
  }
  if (!show) {
    return;
  }

  const bool on = IsShieldsOnForPage();
  // Sumo blue: #2E6DDF on a light address bar, its light step #5A9AFE on a
  // dark one (dark mode, Tor windows), like the Chat button.
  const bool dark =
      GetColorProvider() &&
      color_utils::IsDark(
          GetColorProvider()->GetColor(kColorLocationBarBackground));
  gfx::ImageSkia icon =
      gfx::CanvasImageSource::MakeImageSkia<ShieldedWrestlerSource>(
          *ui::ResourceBundle::GetSharedInstance().GetImageSkiaNamed(
              IDR_PRODUCT_LOGO_16),
          dark ? SkColorSetRGB(0x5A, 0x9A, 0xFE)
               : SkColorSetRGB(0x2E, 0x6D, 0xDF));
  std::u16string badge;
  if (on) {
    const int count = BlockedCount();
    if (count > 0) {
      badge = count > 99 ? u"99+" : base::NumberToString16(count);
    }
  } else {
    // Grey and faded: Shields are off for this site.
    icon = gfx::ImageSkiaOperations::CreateHSLShiftedImage(
        icon, color_utils::HSL{-1, 0, 0.75});
    icon = gfx::ImageSkiaOperations::CreateTransparentImage(icon, 0.6);
  }
  const gfx::ImageSkia image(
      std::make_unique<ShieldsIconSource>(std::move(icon), std::move(badge)),
      gfx::Size(kAreaWidth, kAreaHeight));
  SetImageModel(views::Button::STATE_NORMAL,
                ui::ImageModel::FromImageSkia(image));
  TooltipTextChanged();
}

std::u16string SumoShieldsButton::GetRenderedTooltipText(
    const gfx::Point& p) const {
  if (!IsShieldsOnForPage()) {
    return u"Sumo Shields are off for this site";
  }
  const int count = BlockedCount();
  return u"Sumo Shields: " + base::NumberToString16(count) +
         (count == 1 ? u" ad or tracker blocked" : u" ads and trackers blocked");
}

void SumoShieldsButton::OnThemeChanged() {
  LabelButton::OnThemeChanged();
  SetHasInkDropActionOnClick(true);
  ConfigureInkDropForRefresh2023(this, kColorOmniboxIconHover,
                                 kColorOmniboxIconPressed);
  Refresh();
}

void SumoShieldsButton::OnShieldsTabStateChanged() {
  Refresh();
}

void SumoShieldsButton::OnShieldsTabHelperDestroying() {
  tab_observation_.Reset();
  web_contents_ = nullptr;
}

void SumoShieldsButton::ButtonPressed() {
  if (bubble_tracker_.view()) {
    bubble_tracker_.view()->GetWidget()->Close();
    return;
  }
  if (!web_contents_) {
    return;
  }
  bubble_tracker_.SetView(
      SumoShieldsBubbleView::Show(this, web_contents_.get()));
}

BEGIN_METADATA(SumoShieldsButton)
END_METADATA
