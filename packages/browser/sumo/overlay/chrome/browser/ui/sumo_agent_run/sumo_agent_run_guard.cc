// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_agent_run/sumo_agent_run_guard.h"

#include <memory>
#include <utility>
#include <vector>

#include "base/command_line.h"
#include "base/containers/flat_set.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/lifetime/browser_shutdown.h"
#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/tabs/sumo_close_group_hook.h"
#include "chrome/browser/ui/tabs/tab_group_model.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "components/constrained_window/constrained_window_views.h"
#include "components/sessions/content/session_tab_helper.h"
#include "components/tab_groups/tab_group_id.h"
#include "components/tabs/public/tab_group.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/base_window.h"
#include "ui/base/models/dialog_model.h"
#include "ui/gfx/range/range.h"

namespace sumo_agent_run {

namespace {

base::flat_set<int>& Guarded() {
  static base::NoDestructor<base::flat_set<int>> tabs;
  return *tabs;
}

int TabId(content::WebContents* contents) {
  return sessions::SessionTabHelper::IdForTab(contents).id();
}

bool AutomationLaunch() {
  return !base::CommandLine::ForCurrentProcess()->HasSwitch(
             sumo_close_warning::kForceSwitch) &&
         sumo_close_warning::IsAutomationLaunch();
}

// Answers once: OK, Cancel, the dialog's X, or the dialog going away.
class AskDelegate : public ui::DialogModelDelegate {
 public:
  AskDelegate(int tab_id, base::OnceCallback<void(bool)> done)
      : tab_id_(tab_id), done_(std::move(done)) {}

  void Answer(bool close) {
    if (!done_) {
      return;
    }
    if (close) {
      // The close that follows must not ask again.
      Guarded().erase(tab_id_);
    }
    LOG(INFO) << "sumo agent run guard: tab " << tab_id_ << " "
              << (close ? "closed (run stops)" : "kept open");
    std::move(done_).Run(close);
  }

 private:
  const int tab_id_;
  base::OnceCallback<void(bool)> done_;
};

class Handler : public UnloadController::TabUnloadHandler {
 public:
  bool ShouldSkipBeforeUnload(content::WebContents* contents) const override {
    return false;
  }

  bool ShouldShowCustomConfirmation(
      content::WebContents* contents) const override {
    if (browser_shutdown::IsTryingToQuit() ||
        browser_shutdown::HasShutdownStarted() ||
        sumo_close_warning::ScopedSkip::IsActive() || AutomationLaunch()) {
      return false;
    }
    return IsGuarded(contents);
  }

  bool ShowCustomConfirmation(
      content::WebContents* contents,
      base::OnceCallback<void(bool)> on_closed) override {
    tabs::TabInterface* tab = tabs::TabInterface::GetFromContents(contents);
    BrowserWindowInterface* browser =
        tab ? tab->GetBrowserWindowInterface() : nullptr;
    if (!browser || !browser->GetWindow()) {
      return false;
    }
    const int tab_id = TabId(contents);
    auto delegate = std::make_unique<AskDelegate>(tab_id, std::move(on_closed));
    AskDelegate* answer = delegate.get();
    std::unique_ptr<ui::DialogModel> model =
        ui::DialogModel::Builder(std::move(delegate))
            .SetTitle(u"Close anyway?")
            .AddParagraph(ui::DialogModelLabel(
                u"This tab has an assistant running. Closing it will stop the "
                u"current run."))
            .AddOkButton(
                base::BindOnce(&AskDelegate::Answer, base::Unretained(answer),
                               true),
                ui::DialogModel::Button::Params().SetLabel(u"Close anyway"))
            .AddCancelButton(
                base::BindOnce(&AskDelegate::Answer, base::Unretained(answer),
                               false),
                ui::DialogModel::Button::Params().SetLabel(u"Keep tab"))
            .SetCloseActionCallback(base::BindOnce(
                &AskDelegate::Answer, base::Unretained(answer), false))
            .SetDialogDestroyingCallback(base::BindOnce(
                &AskDelegate::Answer, base::Unretained(answer), false))
            .Build();
    LOG(INFO) << "sumo agent run guard: asking before closing tab " << tab_id;
    constrained_window::ShowBrowserModal(
        std::move(model), browser->GetWindow()->GetNativeWindow());
    return true;
  }
};

// Sumo: one answer for a whole group, so Cancel keeps every tab.
class GroupAskDelegate : public ui::DialogModelDelegate {
 public:
  explicit GroupAskDelegate(base::OnceCallback<void(bool)> done)
      : done_(std::move(done)) {}

  void Answer(bool close) {
    if (!done_) {
      return;
    }
    // Close after the dialog's own callback has returned.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(std::move(done_), close));
  }

 private:
  base::OnceCallback<void(bool)> done_;
};

void CloseGroupAfterAnswer(base::WeakPtr<BrowserWindowInterface> browser,
                           tab_groups::TabGroupId group,
                           std::vector<int> guarded,
                           bool close) {
  LOG(INFO) << "sumo agent run guard: group "
            << (close ? "closed (run stops)" : "kept open");
  if (!close || !browser) {
    return;
  }
  // The close that follows must not ask again, for the group or its tabs.
  for (int tab_id : guarded) {
    Guarded().erase(tab_id);
  }
  TabStripModel* model = browser->GetTabStripModel();
  if (model && model->group_model() &&
      model->group_model()->ContainsTabGroup(group)) {
    model->CloseAllTabsInGroup(group);
  }
}

// Closing a group that holds a running assistant's tab asks once first.
bool AskBeforeGroupClose(TabStripModel* model,
                         const tab_groups::TabGroupId& group) {
  if (browser_shutdown::IsTryingToQuit() ||
      browser_shutdown::HasShutdownStarted() ||
      sumo_close_warning::ScopedSkip::IsActive() || AutomationLaunch() ||
      !model->group_model() || !model->group_model()->ContainsTabGroup(group)) {
    return false;
  }
  const gfx::Range range = model->group_model()->GetTabGroup(group)->ListTabs();
  std::vector<int> guarded;
  for (size_t index = range.start(); index < range.end(); ++index) {
    content::WebContents* contents =
        model->GetWebContentsAt(static_cast<int>(index));
    if (IsGuarded(contents)) {
      guarded.push_back(TabId(contents));
    }
  }
  if (guarded.empty()) {
    return false;
  }
  tabs::TabInterface* tab = model->GetTabAtIndex(static_cast<int>(range.start()));
  BrowserWindowInterface* browser =
      tab ? tab->GetBrowserWindowInterface() : nullptr;
  if (!browser || !browser->GetWindow()) {
    return false;
  }
  auto delegate = std::make_unique<GroupAskDelegate>(base::BindOnce(
      &CloseGroupAfterAnswer, browser->GetWeakPtr(), group, guarded));
  GroupAskDelegate* answer = delegate.get();
  std::unique_ptr<ui::DialogModel> dialog =
      ui::DialogModel::Builder(std::move(delegate))
          .SetTitle(u"Close the group and stop the task?")
          .AddParagraph(ui::DialogModelLabel(
              u"An assistant task is running in this group. Closing the group "
              u"stops the task and closes its tabs."))
          .AddOkButton(base::BindOnce(&GroupAskDelegate::Answer,
                                      base::Unretained(answer), true),
                       ui::DialogModel::Button::Params().SetLabel(
                           u"Stop task and close"))
          .AddCancelButton(base::BindOnce(&GroupAskDelegate::Answer,
                                          base::Unretained(answer), false),
                           ui::DialogModel::Button::Params().SetLabel(
                               u"Keep group"))
          .SetCloseActionCallback(base::BindOnce(
              &GroupAskDelegate::Answer, base::Unretained(answer), false))
          .SetDialogDestroyingCallback(base::BindOnce(
              &GroupAskDelegate::Answer, base::Unretained(answer), false))
          .Build();
  LOG(INFO) << "sumo agent run guard: asking before closing a group with "
            << guarded.size() << " running tab(s)";
  constrained_window::ShowBrowserModal(std::move(dialog),
                                       browser->GetWindow()->GetNativeWindow());
  return true;
}

}  // namespace

void SetGuardedTabs(const std::vector<int>& tab_ids) {
  Guarded() = base::flat_set<int>(tab_ids.begin(), tab_ids.end());
  LOG(INFO) << "sumo agent run guard: " << tab_ids.size() << " tab(s)";
}

bool IsGuarded(content::WebContents* contents) {
  return contents && Guarded().contains(TabId(contents));
}

std::unique_ptr<UnloadController::TabUnloadHandler> CreateUnloadHandler() {
  // Every window's UnloadController asks for one; the group hook is global.
  sumo_tabs::SetCloseGroupHook(&AskBeforeGroupClose);
  return std::make_unique<Handler>();
}

}  // namespace sumo_agent_run
