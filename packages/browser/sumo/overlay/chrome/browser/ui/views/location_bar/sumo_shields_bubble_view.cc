// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/views/location_bar/sumo_shields_bubble_view.h"

#include <array>
#include <memory>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/sumo/core/sumo_constants.h"
#include "chrome/browser/profiles/profile.h"
#include "components/prefs/pref_service.h"
#include "chrome/browser/sumo_shields/sumo_shields_site_settings.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/page_navigator.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/controls/button/toggle_button.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/link.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/layout/layout_provider.h"
#include "ui/views/style/typography.h"
#include "ui/views/widget/widget.h"
#include "url/gurl.h"

namespace {

// Settings > Advanced in the agent app, at the Shields card.
constexpr char kShieldsSettingPath[] =
    "/app.html#/settings/advanced?highlight=shields";

// The kinds of protection, in the panel's order, with their switch labels.
struct CategoryRow {
  sumo_shields::Category category;
  const char16_t* label;
};
constexpr auto kCategories = std::to_array<CategoryRow>({
    {sumo_shields::Category::kAds, u"Block trackers & ads"},
    {sumo_shields::Category::kFingerprinting, u"Block fingerprinting"},
    {sumo_shields::Category::kCookies, u"Block third-party cookies"},
    {sumo_shields::Category::kHttpsUpgrade, u"Upgrade connections to HTTPS"},
});

std::u16string CountText(int count) {
  return base::NumberToString16(count) +
         (count == 1 ? u" ad or tracker blocked on this page"
                     : u" ads and trackers blocked on this page");
}

}  // namespace

// static
SumoShieldsBubbleView* SumoShieldsBubbleView::Show(
    views::View* anchor,
    content::WebContents* web_contents) {
  auto bubble = std::make_unique<SumoShieldsBubbleView>(anchor, web_contents);
  SumoShieldsBubbleView* view = bubble.get();
  views::BubbleDialogDelegateView::CreateBubble(std::move(bubble));
  view->ShowForReason(USER_GESTURE);
  return view;
}

SumoShieldsBubbleView::SumoShieldsBubbleView(views::View* anchor,
                                             content::WebContents* web_contents)
    : LocationBarBubbleDelegateView(anchor, web_contents),
      host_(sumo_shields::SiteKeyForUrl(web_contents->GetLastCommittedURL())) {
  SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
  SetTitle(base::UTF8ToUTF16(host_));
  SetShowCloseButton(true);
  SetCloseOnMainFrameOriginNavigation(true);
  set_fixed_width(views::LayoutProvider::Get()->GetDistanceMetric(
      views::DISTANCE_BUBBLE_PREFERRED_WIDTH));

  const int spacing = views::LayoutProvider::Get()->GetDistanceMetric(
      views::DISTANCE_RELATED_CONTROL_VERTICAL);
  SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kVertical, gfx::Insets(), spacing));

  toggle_ = AddSwitchRow(u"Shields for this site",
                         base::BindRepeating(&SumoShieldsBubbleView::OnToggled,
                                             base::Unretained(this)));

  count_label_ = AddChildView(std::make_unique<views::Label>(
      std::u16string(), views::style::CONTEXT_DIALOG_BODY_TEXT,
      views::style::STYLE_SECONDARY));
  count_label_->SetHorizontalAlignment(gfx::ALIGN_LEFT);

  for (size_t i = 0; i < std::size(kCategories); ++i) {
    category_toggles_[i] = AddSwitchRow(
        kCategories[i].label,
        base::BindRepeating(&SumoShieldsBubbleView::OnCategoryToggled,
                            base::Unretained(this), kCategories[i].category));
  }

  auto* link = AddChildView(std::make_unique<views::Link>(u"Shields settings"));
  link->SetCallback(base::BindRepeating(&SumoShieldsBubbleView::OpenSettings,
                                        base::Unretained(this)));
  link->SetHorizontalAlignment(gfx::ALIGN_LEFT);

  sumo_shields::SumoShieldsTabHelper::CreateForWebContents(web_contents);
  tab_observation_.Observe(
      sumo_shields::SumoShieldsTabHelper::FromWebContents(web_contents));
  toggle_->SetIsOn(IsOn());
  UpdateState();
}

SumoShieldsBubbleView::~SumoShieldsBubbleView() = default;

views::ToggleButton* SumoShieldsBubbleView::AddSwitchRow(
    const std::u16string& text,
    views::Button::PressedCallback callback) {
  auto* row = AddChildView(std::make_unique<views::View>());
  auto* row_layout = row->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal, gfx::Insets(),
      views::LayoutProvider::Get()->GetDistanceMetric(
          views::DISTANCE_RELATED_LABEL_HORIZONTAL)));
  row_layout->set_cross_axis_alignment(
      views::BoxLayout::CrossAxisAlignment::kCenter);
  auto* label = row->AddChildView(std::make_unique<views::Label>(
      text, views::style::CONTEXT_DIALOG_BODY_TEXT,
      views::style::STYLE_PRIMARY));
  label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
  row_layout->SetFlexForView(label, 1);
  auto* toggle = row->AddChildView(
      std::make_unique<views::ToggleButton>(std::move(callback)));
  toggle->GetViewAccessibility().SetName(text);
  return toggle;
}

bool SumoShieldsBubbleView::IsOn() const {
  if (!web_contents()) {
    return false;
  }
  const Profile* profile =
      Profile::FromBrowserContext(web_contents()->GetBrowserContext());
  return sumo_shields::IsShieldsOnForHost(profile->GetPrefs(), host_);
}

void SumoShieldsBubbleView::UpdateState() {
  const PrefService* prefs =
      web_contents() ? Profile::FromBrowserContext(
                           web_contents()->GetBrowserContext())
                           ->GetPrefs()
                     : nullptr;
  const bool on = IsOn();
  for (size_t i = 0; i < std::size(kCategories); ++i) {
    // Shields off for the site turns every kind off there.
    category_toggles_[i]->SetIsOn(
        prefs && sumo_shields::IsCategoryOnForHost(prefs, host_,
                                                   kCategories[i].category));
    category_toggles_[i]->SetEnabled(on);
  }
  if (!on) {
    count_label_->SetText(u"Shields are off for this site");
    return;
  }
  const auto* helper =
      web_contents()
          ? sumo_shields::SumoShieldsTabHelper::FromWebContents(web_contents())
          : nullptr;
  count_label_->SetText(CountText(helper ? helper->blocked_count() : 0));
}

void SumoShieldsBubbleView::OnToggled() {
  if (!web_contents() || host_.empty()) {
    return;
  }
  Profile* profile =
      Profile::FromBrowserContext(web_contents()->GetBrowserContext());
  sumo_shields::SetShieldsForHost(profile->GetPrefs(), host_,
                                  toggle_->GetIsOn());
  UpdateState();
  ReloadPage();
}

void SumoShieldsBubbleView::OnCategoryToggled(
    sumo_shields::Category category) {
  if (!web_contents() || host_.empty()) {
    return;
  }
  for (size_t i = 0; i < std::size(kCategories); ++i) {
    if (kCategories[i].category != category) {
      continue;
    }
    Profile* profile =
        Profile::FromBrowserContext(web_contents()->GetBrowserContext());
    // Cookies reach Chromium's cookie settings through the Shields service,
    // which watches these prefs (sumo_shields_cookies.h).
    sumo_shields::SetCategoryForHost(profile->GetPrefs(), host_, category,
                                     category_toggles_[i]->GetIsOn());
  }
  UpdateState();
  ReloadPage();
}

void SumoShieldsBubbleView::ReloadPage() {
  // Apply it to the page now, like Brave.
  web_contents()->GetController().Reload(content::ReloadType::NORMAL,
                                         /*check_for_repost=*/true);
}

void SumoShieldsBubbleView::OpenSettings() {
  if (!web_contents()) {
    return;
  }
  const GURL url(std::string("chrome-extension://") +
                 sumo::kAgentExtensionId + kShieldsSettingPath);
  web_contents()->OpenURL(
      content::OpenURLParams(url, content::Referrer(),
                             WindowOpenDisposition::kNewForegroundTab,
                             ui::PAGE_TRANSITION_AUTO_TOPLEVEL,
                             /*is_renderer_initiated=*/false),
      /*navigation_handle_callback=*/{});
  GetWidget()->Close();
}

void SumoShieldsBubbleView::OnShieldsTabStateChanged() {
  UpdateState();
}

void SumoShieldsBubbleView::OnShieldsTabHelperDestroying() {
  tab_observation_.Reset();
}

BEGIN_METADATA(SumoShieldsBubbleView)
END_METADATA
