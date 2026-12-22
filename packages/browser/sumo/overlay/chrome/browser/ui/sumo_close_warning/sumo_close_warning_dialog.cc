// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_close_warning/sumo_close_warning_dialog.h"

#include <memory>
#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "chrome/browser/lifetime/browser_shutdown.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/constrained_window/constrained_window_views.h"
#include "components/prefs/pref_service.h"
#include "ui/base/base_window.h"
#include "ui/base/interaction/element_identifier.h"
#include "ui/base/models/dialog_model.h"

namespace sumo_close_warning {

namespace {

DEFINE_LOCAL_ELEMENT_IDENTIFIER_VALUE(kDontAskAgainCheckbox);

// A launch made for automation (the agents' Sumo, tests) closes its own
// windows and never asks, unless a test asks for the question.
bool AutomationLaunch() {
  return !base::CommandLine::ForCurrentProcess()->HasSwitch(kForceSwitch) &&
         IsAutomationLaunch();
}

class AskDelegate : public ui::DialogModelDelegate {
 public:
  AskDelegate(Profile* profile, base::OnceCallback<void(bool)> done)
      : profile_(profile), done_(std::move(done)) {}

  void Answer(bool close) {
    if (!done_) {
      return;
    }
    const bool dont_ask_again =
        close && dialog_model()
                     ->GetCheckboxByUniqueId(kDontAskAgainCheckbox)
                     ->is_checked();
    if (dont_ask_again) {
      profile_->GetPrefs()->SetBoolean(kEnabledPref, false);
    }
    LOG(INFO) << "sumo close warning: "
              << (close ? "close all" : "kept open")
              << (dont_ask_again ? " (don't ask again)" : "");
    std::move(done_).Run(close);
  }

 private:
  // The original profile (an Incognito window's too): the setting is the
  // person's, kept across windows. It outlives the window's dialog.
  raw_ptr<Profile> profile_;
  base::OnceCallback<void(bool)> done_;
};

}  // namespace

bool ShouldAsk(BrowserWindowInterface* browser) {
  if (ScopedSkip::IsActive() || browser_shutdown::IsTryingToQuit() ||
      browser_shutdown::HasShutdownStarted()) {
    return false;
  }
  if (browser->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      browser->GetTabStripModel()->count() < 2 || AutomationLaunch()) {
    return false;
  }
  return browser->GetProfile()->GetOriginalProfile()->GetPrefs()->GetBoolean(
      kEnabledPref);
}

void Ask(BrowserWindowInterface* browser, base::OnceCallback<void(bool)> done) {
  const int tabs = browser->GetTabStripModel()->count();
  auto delegate = std::make_unique<AskDelegate>(
      browser->GetProfile()->GetOriginalProfile(), std::move(done));
  AskDelegate* answer = delegate.get();
  // The delegate, these callbacks and the dialog go away together.
  std::unique_ptr<ui::DialogModel> model =
      ui::DialogModel::Builder(std::move(delegate))
          .SetTitle(u"Close all " + base::NumberToString16(tabs) + u" tabs?")
          .AddParagraph(ui::DialogModelLabel(
              u"Closing this window closes all of its tabs."))
          .AddCheckbox(kDontAskAgainCheckbox,
                       ui::DialogModelLabel(u"Don't ask me again"))
          .AddOkButton(base::BindOnce(&AskDelegate::Answer,
                                      base::Unretained(answer), true),
                       ui::DialogModel::Button::Params().SetLabel(u"Close all"))
          .AddCancelButton(
              base::BindOnce(&AskDelegate::Answer, base::Unretained(answer),
                             false),
              ui::DialogModel::Button::Params().SetLabel(u"Cancel"))
          .SetCloseActionCallback(base::BindOnce(
              &AskDelegate::Answer, base::Unretained(answer), false))
          .SetDialogDestroyingCallback(base::BindOnce(
              &AskDelegate::Answer, base::Unretained(answer), false))
          .Build();
  LOG(INFO) << "sumo close warning: asking before closing " << tabs
            << " tabs";
  constrained_window::ShowBrowserModal(std::move(model),
                                       browser->GetWindow()->GetNativeWindow());
}

}  // namespace sumo_close_warning
