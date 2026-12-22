// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/views/sumo_notices/sumo_notice_popup_view.h"

#include <memory>
#include <utility>

#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/task/thread_pool.h"
#include "build/build_config.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/core/SkRRect.h"
#include "third_party/skia/include/core/SkRect.h"
#include "ui/base/cursor/cursor.h"
#include "ui/base/cursor/mojom/cursor_type.mojom-shared.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "ui/base/models/image_model.h"
#include "ui/base/mojom/dialog_button.mojom.h"
#include "ui/views/accessibility/view_accessibility.h"
#include "ui/views/bubble/bubble_border.h"
#include "ui/views/controls/button/button.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/controls/label.h"
#include "ui/views/controls/link.h"
#include "ui/views/layout/box_layout.h"
#include "ui/views/layout/layout_provider.h"
#include "ui/views/style/typography.h"
#include "ui/views/view.h"
#include "ui/views/widget/widget.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>

#include <mmsystem.h>
#endif

namespace sumo_notices {

namespace {

constexpr int kWidth = 340;
constexpr int kThumbnailSize = 50;
// Space between the popup's shadow and the work area's corner.
constexpr int kCornerMargin = 8;
constexpr base::TimeDelta kShowTime = base::Seconds(20);

// The notice's body (thumbnail and text): one click target with a hand
// cursor. It is never focusable, so nothing in the popup can take the focus.
class NoticeBody : public views::Button {
  METADATA_HEADER(NoticeBody, views::Button)

 public:
  NoticeBody(PressedCallback callback,
             const std::u16string& text,
             const gfx::ImageSkia& thumbnail)
      : views::Button(std::move(callback)) {
    SetFocusBehavior(FocusBehavior::NEVER);
    auto* layout = SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kHorizontal, gfx::Insets(),
        views::LayoutProvider::Get()->GetDistanceMetric(
            views::DISTANCE_RELATED_LABEL_HORIZONTAL)));
    layout->set_cross_axis_alignment(
        views::BoxLayout::CrossAxisAlignment::kStart);
    if (!thumbnail.isNull()) {
      auto* image = AddChildView(std::make_unique<views::ImageView>(
          ui::ImageModel::FromImageSkia(thumbnail)));
      image->SetImageSize(gfx::Size(kThumbnailSize, kThumbnailSize));
      image->SetClipPath(SkPath::RRect(SkRRect::MakeRectXY(
          SkRect::MakeWH(kThumbnailSize, kThumbnailSize), 6, 6)));
      image->SetCanProcessEventsWithinSubtree(false);
    }
    if (!text.empty()) {
      auto* label = AddChildView(std::make_unique<views::Label>(
          text, views::style::CONTEXT_DIALOG_BODY_TEXT,
          views::style::STYLE_SECONDARY));
      label->SetMultiLine(true);
      label->SetMaxLines(3);
      label->SetHorizontalAlignment(gfx::ALIGN_LEFT);
      label->SetCanProcessEventsWithinSubtree(false);
      layout->SetFlexForView(label, 1);
    }
    GetViewAccessibility().SetName(text);
  }

  // views::View:
  ui::Cursor GetCursor(const ui::MouseEvent& event) override {
    return ui::mojom::CursorType::kHand;
  }
};

BEGIN_METADATA(NoticeBody)
END_METADATA

// The popup's contents: holds the popup open while the pointer is on it.
class NoticeContents : public views::View {
  METADATA_HEADER(NoticeContents, views::View)

 public:
  explicit NoticeContents(base::WeakPtr<SumoNoticePopup> popup)
      : popup_(std::move(popup)) {
    SetNotifyEnterExitOnChild(true);
    SetLayoutManager(std::make_unique<views::BoxLayout>(
        views::BoxLayout::Orientation::kVertical));
  }

  // views::View:
  void OnMouseEntered(const ui::MouseEvent& event) override {
    if (popup_) {
      popup_->HoldOpen(true);
    }
  }
  void OnMouseExited(const ui::MouseEvent& event) override {
    if (popup_) {
      popup_->HoldOpen(false);
    }
  }

 private:
  base::WeakPtr<SumoNoticePopup> popup_;
};

BEGIN_METADATA(NoticeContents)
END_METADATA

#if BUILDFLAG(IS_WIN)
// The sound of a Windows notification, from the user's sound scheme, at the
// system-sounds volume. Played to the end on this blocking worker (no
// SND_ASYNC), so the result says whether it played; when the scheme has no
// such sound, the default beep plays instead: one sound either way.
void PlayNotificationSound() {
  if (::PlaySoundW(L"Notification.Default", nullptr,
                   SND_ALIAS | SND_NODEFAULT | SND_SYSTEM)) {
    LOG(INFO) << "sumo notices: sound played";
    return;
  }
  const DWORD error = ::GetLastError();
  const bool beeped = ::MessageBeep(MB_OK);
  LOG(INFO) << "sumo notices: the notification sound did not play (error "
            << error << "); default beep " << (beeped ? "played" : "failed");
}
#endif

}  // namespace

// static
base::WeakPtr<SumoNoticePopup> SumoNoticePopup::Show(
    gfx::NativeView parent,
    const gfx::Rect& work_area,
    const std::u16string& title,
    const std::u16string& text,
    const gfx::ImageSkia& thumbnail,
    ClosedCallback closed) {
  auto popup = std::make_unique<SumoNoticePopup>(
      parent, work_area, title, text, thumbnail, std::move(closed));
  base::WeakPtr<SumoNoticePopup> weak = popup->weak_factory_.GetWeakPtr();
  views::Widget* widget = views::BubbleDialogDelegate::CreateBubbleDeprecated(
      std::move(popup), views::Widget::InitParams::NATIVE_WIDGET_OWNS_WIDGET);
  // Shown without activation: the window and field being typed in keep the
  // focus and the caret.
  widget->ShowInactive();
#if BUILDFLAG(IS_WIN)
  base::ThreadPool::PostTask(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&PlayNotificationSound));
#endif
  LOG(INFO) << "sumo notices: popup shown at "
            << widget->GetWindowBoundsInScreen().ToString() << " in work area "
            << work_area.ToString();
  return weak;
}

SumoNoticePopup::SumoNoticePopup(gfx::NativeView parent,
                                 const gfx::Rect& work_area,
                                 const std::u16string& title,
                                 const std::u16string& text,
                                 const gfx::ImageSkia& thumbnail,
                                 ClosedCallback closed)
    : views::BubbleDialogDelegate(nullptr, views::BubbleBorder::BOTTOM_RIGHT),
      closed_(std::move(closed)) {
  // Owned by the browser window: above it, never above another app.
  set_parent_window(parent);
  SetAnchorRect(gfx::Rect(work_area.right() - kCornerMargin,
                          work_area.bottom() - kCornerMargin, 0, 0));
  set_adjust_if_offscreen(true);
  // It stays activatable and is shown with ShowInactive(), as Chrome's own
  // toasts with a button are: a widget that cannot be activated answers a real
  // mouse click with MA_NOACTIVATEANDEAT (HWNDMessageHandler::OnMouseActivate),
  // so Windows throws away every click on its X, its text and its link. Shown
  // inactive, it takes no focus when it opens; a click on it is the user's own.
  set_close_on_deactivate(false);
  set_focus_traversable_from_anchor_view(false);
  SetButtons(static_cast<int>(ui::mojom::DialogButton::kNone));
  SetShowCloseButton(true);
  SetTitle(title);
  SetShowTitle(!title.empty());
  set_fixed_width(kWidth);

  auto contents =
      std::make_unique<NoticeContents>(weak_factory_.GetWeakPtr());
  contents->AddChildView(std::make_unique<NoticeBody>(
      base::BindRepeating(&SumoNoticePopup::Finish,
                          weak_factory_.GetWeakPtr(), PopupResult::kClicked),
      text, thumbnail));
  SetContentsView(std::move(contents));

  // Under it, small: who it is from, and the way to turn them off.
  auto footnote = std::make_unique<views::View>();
  footnote->SetLayoutManager(std::make_unique<views::BoxLayout>(
      views::BoxLayout::Orientation::kHorizontal));
  footnote->AddChildView(std::make_unique<views::Label>(
      u"Amplified Architect · ", views::style::CONTEXT_DIALOG_BODY_TEXT,
      views::style::STYLE_HINT));
  auto* link = footnote->AddChildView(std::make_unique<views::Link>(
      u"Turn off these notifications", views::style::CONTEXT_DIALOG_BODY_TEXT));
  link->SetFocusBehavior(views::View::FocusBehavior::NEVER);
  link->SetCallback(base::BindRepeating(&SumoNoticePopup::Finish,
                                        weak_factory_.GetWeakPtr(),
                                        PopupResult::kTurnOff));
  SetFootnoteView(std::move(footnote));

  RegisterWindowClosingCallback(base::BindOnce(&SumoNoticePopup::OnClosing,
                                               weak_factory_.GetWeakPtr()));
  close_timer_.Start(FROM_HERE, kShowTime,
                     base::BindOnce(&SumoNoticePopup::Finish,
                                    weak_factory_.GetWeakPtr(),
                                    PopupResult::kTimedOut));
}

SumoNoticePopup::~SumoNoticePopup() = default;

void SumoNoticePopup::HoldOpen(bool hold) {
  if (closing_) {
    return;
  }
  if (hold) {
    close_timer_.Stop();
    return;
  }
  close_timer_.Start(FROM_HERE, kShowTime / 2,
                     base::BindOnce(&SumoNoticePopup::Finish,
                                    weak_factory_.GetWeakPtr(),
                                    PopupResult::kTimedOut));
}

void SumoNoticePopup::Finish(PopupResult result) {
  if (closing_ || !GetWidget()) {
    return;
  }
  closing_ = true;
  result_ = result;
  close_timer_.Stop();
  GetWidget()->Close();
}

void SumoNoticePopup::OnClosing() {
  closing_ = true;
  close_timer_.Stop();
  if (closed_) {
    std::move(closed_).Run(result_);
  }
}

}  // namespace sumo_notices
