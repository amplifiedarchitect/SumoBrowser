// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#ifndef CHROME_BROWSER_UI_VIEWS_SUMO_NOTICES_SUMO_NOTICE_POPUP_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_SUMO_NOTICES_SUMO_NOTICE_POPUP_VIEW_H_

#include <string>

#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/timer/timer.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/gfx/native_ui_types.h"
#include "ui/views/bubble/bubble_dialog_delegate_view.h"

namespace sumo_notices {

// How a notice popup ended.
enum class PopupResult {
  kClicked,    // the notice: its link opens
  kDismissed,  // the close button
  kTurnOff,    // "Turn off these notifications": the setting opens
  kTimedOut,   // left on its own
  kHidden,     // closed by Sumo (something went full screen, Sumo closing)
};

// The Sumo notification popup: a small box at the bottom right of the
// screen's work area, like a system tray notification. Title, up to three
// lines of plain text, an optional 50x50 thumbnail, a close button, and under
// it the "Turn off these notifications" link. It takes no focus when it opens
// (the window being typed in keeps it and its caret; only a click on the popup
// itself activates it), it is owned by the browser window
// (never above another app), and it leaves on its own after 20 s (held while
// the pointer is on it). The widget owns it.
class SumoNoticePopup : public views::BubbleDialogDelegate {
 public:
  using ClosedCallback = base::OnceCallback<void(PopupResult)>;

  // Shows the popup without activating anything and plays the Windows
  // notification sound once. `parent` is the browser window's native view;
  // `work_area` the work area (screen DIPs) of the display it is on.
  static base::WeakPtr<SumoNoticePopup> Show(gfx::NativeView parent,
                                             const gfx::Rect& work_area,
                                             const std::u16string& title,
                                             const std::u16string& text,
                                             const gfx::ImageSkia& thumbnail,
                                             ClosedCallback closed);

  SumoNoticePopup(gfx::NativeView parent,
                  const gfx::Rect& work_area,
                  const std::u16string& title,
                  const std::u16string& text,
                  const gfx::ImageSkia& thumbnail,
                  ClosedCallback closed);
  SumoNoticePopup(const SumoNoticePopup&) = delete;
  SumoNoticePopup& operator=(const SumoNoticePopup&) = delete;
  ~SumoNoticePopup() override;

  // Closes it with `result`.
  void Finish(PopupResult result);

  // Pauses / restarts the 20 s while the pointer is on the popup.
  void HoldOpen(bool hold);

 private:
  void OnClosing();

  base::OneShotTimer close_timer_;
  ClosedCallback closed_;
  PopupResult result_ = PopupResult::kDismissed;
  bool closing_ = false;
  base::WeakPtrFactory<SumoNoticePopup> weak_factory_{this};
};

}  // namespace sumo_notices

#endif  // CHROME_BROWSER_UI_VIEWS_SUMO_NOTICES_SUMO_NOTICE_POPUP_VIEW_H_
