// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_link/sumo_link_tray.h"

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/callback_list.h"
#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/scoped_multi_source_observation.h"
#include "base/scoped_observation.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/lifetime/application_lifetime.h"
#include "chrome/browser/lifetime/browser_shutdown.h"
#include "chrome/browser/lifetime/termination_notification.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/profiles/profile_manager.h"
#include "chrome/browser/status_icons/status_icon.h"
#include "chrome/browser/status_icons/status_icon_menu_model.h"
#include "chrome/browser/status_icons/status_icon_observer.h"
#include "chrome/browser/status_icons/status_tray.h"
#include "chrome/browser/sumo/core/sumo_constants.h"
#include "chrome/browser/sumo_close_warning/sumo_close_warning.h"
#include "chrome/browser/sumo_link/sumo_link_prefs.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_collection.h"
#include "chrome/browser/ui/browser_window/public/browser_collection_observer.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/sumo_link/sumo_tray_host.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/unload_controller.h"
#include "chrome/common/chrome_switches.h"
#include "components/constrained_window/constrained_window_views.h"
#include "components/keep_alive_registry/keep_alive_types.h"
#include "components/keep_alive_registry/scoped_keep_alive.h"
#include "components/prefs/pref_service.h"
#include "content/public/browser/browser_thread.h"
#include "ui/base/base_window.h"
#include "ui/base/interaction/element_identifier.h"
#include "ui/base/models/dialog_model.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/ui_base_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/message_center/public/cpp/notifier_id.h"
#include "ui/views/widget/widget.h"
#include "ui/views/widget/widget_observer.h"
#include "url/gurl.h"

#if BUILDFLAG(IS_WIN)
#include "chrome/browser/win/app_icon.h"
#include "ui/gfx/image/image.h"
#include "ui/gfx/image/image_family.h"
#else
#include "chrome/grit/chrome_unscaled_resources.h"
#include "ui/base/resource/resource_bundle.h"
#endif

namespace sumo_link_tray {

namespace {

// A Mac app keeps running when its last window closes; ChromeOS has no tray.
constexpr bool kSupported = BUILDFLAG(IS_WIN) || BUILDFLAG(IS_LINUX);

// Settings > Advanced in the agent app, scrolled to the tray switch and ringed
// (packages/agent apps/app/screens/advanced-settings, SumoLinkCard).
constexpr char kSettingPath[] =
    "/app.html#/settings/advanced?highlight=sumo-link-tray";

constexpr char16_t kTitle[] = u"Sumo keeps running in the tray";
constexpr char16_t kText[] =
    u"SumoLink is on, so closing Sumo keeps it running in the system tray. "
    u"Your phone stays connected to this computer. Click the Sumo icon in the "
    u"tray to open Sumo again, or right-click it to quit.";
constexpr char16_t kBalloonText[] =
    u"SumoLink is on, so Sumo stays available to your phone. Click to "
    u"change this in Settings.";
// The same notice on a desktop that shows no tray icons.
constexpr char16_t kNoTrayTitle[] = u"Sumo keeps running";
constexpr char16_t kNoTrayText[] =
    u"SumoLink is on, so closing Sumo minimizes it. Your phone stays connected "
    u"to this computer. To quit, choose Exit in Sumo's menu.";

// A sign-in start is often there before the desktop's tray: it is asked for
// again this often, this many times.
constexpr base::TimeDelta kSignInTrayWait = base::Seconds(5);
constexpr int kSignInTrayTries = 4;

// The tray menu's commands (they only mean something to this menu).
enum Command {
  kOpenCommand = 1,
  kSettingCommand,
  kQuitCommand,
};

DEFINE_LOCAL_ELEMENT_IDENTIFIER_VALUE(kDontShowAgainCheckbox);

bool LocalStateBool(const char* name) {
  PrefService* local_state =
      g_browser_process ? g_browser_process->local_state() : nullptr;
  return local_state && local_state->FindPreference(name) &&
         local_state->GetBoolean(name);
}

// SumoLink on, its tray setting on, nothing quitting, a person's launch.
bool TrayApplies() {
  if (!kSupported || browser_shutdown::IsTryingToQuit() ||
      browser_shutdown::HasShutdownStarted()) {
    return false;
  }
  if (!base::CommandLine::ForCurrentProcess()->HasSwitch(kForceSwitch) &&
      sumo_close_warning::IsAutomationLaunch()) {
    return false;
  }
  return LocalStateBool(sumo_link::kEnabledPref) &&
         LocalStateBool(sumo_link::kTrayOnClosePref);
}

bool IsOnScreen(BrowserWindowInterface* browser) {
  ui::BaseWindow* window = browser->GetWindow();
  return window && window->IsVisible();  // a minimized window counts
}

// Any Sumo window other than `browser` on screen.
bool OtherWindowOnScreen(BrowserWindowInterface* browser) {
  bool found = false;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* other) {
        if (other != browser && IsOnScreen(other)) {
          found = true;
        }
        return !found;
      });
  return found;
}

views::Widget* WidgetOf(BrowserWindowInterface* browser) {
  ui::BaseWindow* window = browser->GetWindow();
  return window ? views::Widget::GetWidgetForNativeWindow(
                      window->GetNativeWindow())
                : nullptr;
}

// The tray icon: the app's own icon at the tray's size, as Chromium's
// background mode draws it.
gfx::ImageSkia TrayImage() {
#if BUILDFLAG(IS_WIN)
  std::unique_ptr<gfx::ImageFamily> family = GetAppIconImageFamily();
  if (!family) {
    return gfx::ImageSkia();
  }
  return family->CreateExact(GetSmallAppIconSize()).AsImageSkia();
#else
  const gfx::ImageSkia* image =
      ui::ResourceBundle::GetSharedInstance().GetImageSkiaNamed(
          IDR_PRODUCT_LOGO_128);
  return image ? *image : gfx::ImageSkia();
#endif
}

GURL SettingUrl() {
  return GURL(std::string("chrome-extension://") + sumo::kAgentExtensionId +
              kSettingPath);
}

// Opens the setting in a new tab of `profile`'s last window (a new window if
// it has none).
void OpenSetting(Profile* profile) {
  if (!profile) {
    return;
  }
  NavigateParams params(profile, SettingUrl(), ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
  params.disposition = WindowOpenDisposition::kNewForegroundTab;
  params.window_action = NavigateParams::WindowAction::kShowWindow;
  Navigate(&params);
  LOG(WARNING) << "sumo link tray: opened " << SettingUrl().spec();
}

// The tray itself: the icon, the hidden windows, and the keep-alive that keeps
// Sumo running when no window is left.
class Tray : public StatusIconObserver,
             public StatusIconMenuModel::Delegate,
             public BrowserCollectionObserver,
             public views::WidgetObserver {
 public:
  static Tray* Get() {
    static base::NoDestructor<Tray> tray;
    return tray.get();
  }

  Tray(const Tray&) = delete;
  Tray& operator=(const Tray&) = delete;

  bool InTray() const {
    return status_icon_ || keep_alive_ || !hidden_.empty();
  }
  bool HasHidden() const { return !hidden_.empty(); }

  bool IsAsking(BrowserWindowInterface* browser) const {
    return asking_ == browser;
  }
  void SetAsking(BrowserWindowInterface* browser) { asking_ = browser; }

  // Hides `browser` into the tray. On a desktop without one it is minimized
  // instead, so it stays in reach.
  void HideWindow(BrowserWindowInterface* browser) {
    CheckTrayHost(base::BindOnce(&Tray::HideWindowNow, base::Unretained(this),
                                 browser->GetWeakPtr()));
  }
  void HideWindowNow(base::WeakPtr<BrowserWindowInterface> weak_browser,
                     bool has_tray) {
    BrowserWindowInterface* browser = weak_browser.get();
    if (!browser || !TrayApplies() || !IsOnScreen(browser)) {
      return;
    }
    ui::BaseWindow* window = browser->GetWindow();
    if (!has_tray || !EnsureIcon()) {
      window->Minimize();
      LOG(WARNING) << "sumo link tray: no system tray, window minimized";
      return;
    }
    hidden_.push_back({browser, window->IsMaximized()});
    if (views::Widget* widget = WidgetOf(browser);
        widget && !widgets_.IsObservingSource(widget)) {
      widgets_.AddObservation(widget);
    }
    window->Hide();
    LOG(WARNING) << "sumo link tray: window hidden, Sumo runs in the tray";
  }

  // The last window is closing for good (Incognito, Tor, or its last tab
  // closed): Sumo keeps running in the tray.
  // Called once per close of the window, maybe twice (before and after its
  // tabs closed): the second call finds the keep-alive and does nothing.
  void KeepRunning(bool notice = true) {
    if (keep_alive_) {
      return;
    }
    if (!EnsureIcon()) {
      return;  // no tray: Sumo quits as usual rather than run unseen
    }
    // The origin Chromium's own background mode uses for the same purpose.
    keep_alive_ = std::make_unique<ScopedKeepAlive>(
        KeepAliveOrigin::BACKGROUND_MODE_MANAGER,
        KeepAliveRestartOption::ENABLED);
    if (notice) {
      CheckTrayHost(
          base::BindOnce(&Tray::OnLastWindowGone, base::Unretained(this)));
    } else {
      CheckTrayHost(base::BindOnce(&Tray::OnSignInStart, base::Unretained(this),
                                   kSignInTrayTries));
    }
  }

  void OnLastWindowGone(bool has_tray) {
    if (!keep_alive_ || !status_icon_) {
      return;  // a window came back meanwhile
    }
    if (!has_tray) {
      LOG(WARNING) << "sumo link tray: no system tray, Sumo ends";
      Leave();
      return;
    }
    if (LocalStateBool(sumo_link::kTrayNoticePref)) {
      status_icon_->DisplayBalloon(
          TrayImage(), kTitle, kBalloonText,
          message_center::NotifierId(
              message_center::NotifierType::SYSTEM_COMPONENT,
              "sumo.link.tray"));
    }
    LOG(WARNING) << "sumo link tray: last window closed, Sumo runs in the tray";
  }

  // Started with no window: into the tray, or, when the desktop turns out to
  // have none, with a minimized window. Never unseen.
  void OnSignInStart(int tries_left, bool has_tray) {
    if (!keep_alive_) {
      return;  // a window came back meanwhile
    }
    if (has_tray) {
      LOG(WARNING) << "sumo link tray: started with no window, Sumo runs in "
                      "the tray";
      return;
    }
    if (tries_left > 1) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE, base::BindOnce([](int tries) {
            CheckTrayHost(base::BindOnce(&Tray::OnSignInStart,
                                         base::Unretained(Tray::Get()), tries));
          }, tries_left - 1),
          kSignInTrayWait);
      return;
    }
    LOG(WARNING) << "sumo link tray: started with no window and no system "
                    "tray, a minimized window opens";
    Open();
    // After the new window has shown itself.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce([] {
          GlobalBrowserCollection::GetInstance()->ForEach(
              [](BrowserWindowInterface* browser) {
                if (ui::BaseWindow* window = browser->GetWindow()) {
                  window->Minimize();
                }
                return true;
              });
        }));
  }

  // Brings Sumo back: the hidden windows, or a new window when there is none
  // (with the user's session restore, as any new window).
  void Open() {
    if (HasHidden()) {
      ShowHiddenAndLeave();
      return;
    }
    // The window first, then the keep-alive goes: in the other order Sumo
    // would start to quit in between.
    Profile* profile = ProfileManager::GetLastUsedProfileAllowedByPolicy();
    if (profile) {
      restoring_ = true;
      chrome::NewEmptyWindow(profile);
      restoring_ = false;
    }
    Leave();
  }

  // The setting, in a tab of the hidden window (shown) or of a new window.
  void OpenSettingAndLeave() {
    if (HasHidden()) {
      ShowHiddenAndLeave();
      OpenSetting(ProfileManager::GetLastUsedProfileAllowedByPolicy());
      return;
    }
    restoring_ = true;
    OpenSetting(ProfileManager::GetLastUsedProfileAllowedByPolicy());
    restoring_ = false;
    Leave();
  }

  // The hidden windows come back as they were; the tray icon goes away.
  void ShowHiddenAndLeave() {
    if (restoring_) {
      return;
    }
    restoring_ = true;
    std::vector<Hidden> windows = std::move(hidden_);
    hidden_.clear();
    widgets_.RemoveAllObservations();
    BrowserWindowInterface* last = nullptr;
    for (const Hidden& hidden : windows) {
      ui::BaseWindow* window = hidden.browser->GetWindow();
      if (!window) {
        continue;
      }
      window->Show();
      if (hidden.maximized && !window->IsMaximized()) {
        window->Maximize();
      }
      last = hidden.browser;
    }
    if (last && last->GetWindow()) {
      last->GetWindow()->Activate();
    }
    restoring_ = false;
    Leave();
    LOG(WARNING) << "sumo link tray: Sumo is back from the tray ("
                 << windows.size() << " window(s))";
  }

 private:
  friend class base::NoDestructor<Tray>;

  struct Hidden {
    raw_ptr<BrowserWindowInterface> browser;
    bool maximized = false;
  };

  Tray() {
    browsers_.Observe(GlobalBrowserCollection::GetInstance());
    terminating_ = browser_shutdown::AddAppTerminatingCallback(
        base::BindOnce(&Tray::OnAppTerminating, base::Unretained(this)));
  }
  ~Tray() override = default;

  bool EnsureIcon() {
    if (status_icon_) {
      return true;
    }
    StatusTray* status_tray = g_browser_process->status_tray();
    if (!status_tray) {
      return false;
    }
    status_icon_ = status_tray->CreateStatusIcon(
        StatusTray::OTHER_ICON, TrayImage(), u"Sumo (SumoLink is on)");
    if (!status_icon_) {
      return false;
    }
    status_icon_->AddObserver(this);
    auto menu = std::make_unique<StatusIconMenuModel>(this);
    menu->AddItem(kOpenCommand, u"Open Sumo");
    menu->AddItem(kSettingCommand, u"Tray settings");
    menu->AddSeparator(ui::NORMAL_SEPARATOR);
    menu->AddItem(kQuitCommand, u"Quit Sumo");
    status_icon_->SetContextMenu(std::move(menu));
    return true;
  }

  // Out of the tray: no icon, no keep-alive (the windows hold Sumo open now).
  void Leave() {
    if (status_icon_) {
      status_icon_->RemoveObserver(this);
      if (StatusTray* status_tray = g_browser_process->status_tray()) {
        status_tray->RemoveStatusIcon(status_icon_);
      }
      status_icon_ = nullptr;
    }
    keep_alive_.reset();
  }

  void Quit() {
    // A hidden window that will ask something on the way out (a page's
    // "Leave site?", downloads in progress) is shown first, so the question
    // is never asked in a window nobody sees.
    bool show = false;
    for (const Hidden& hidden : hidden_) {
      show = show ||
             UnloadController::From(hidden.browser)->TabsNeedBeforeUnloadFired();
    }
    if (show) {
      ShowHiddenAndLeave();
    }
    LOG(WARNING) << "sumo link tray: Quit Sumo from the tray";
    chrome::AttemptUserExit();
    Leave();  // after the quit started: the keep-alive no longer holds Sumo
  }

  // StatusIconObserver (Windows: a left click; Linux opens the menu instead).
  void OnStatusIconClicked() override { Open(); }
#if BUILDFLAG(IS_WIN)
  // Only Windows has balloons.
  void OnBalloonClicked() override { OpenSettingAndLeave(); }
#endif

  // StatusIconMenuModel::Delegate
  void ExecuteCommand(int command_id, int event_flags) override {
    switch (command_id) {
      case kOpenCommand:
        Open();
        break;
      case kSettingCommand:
        OpenSettingAndLeave();
        break;
      case kQuitCommand:
        Quit();
        break;
    }
  }

  // BrowserCollectionObserver: a new window while in the tray means Sumo is
  // back on screen (a link from another app, a launch): the hidden ones too.
  void OnBrowserCreated(BrowserWindowInterface* browser) override {
    if (InTray() && !restoring_) {
      ShowHiddenAndLeave();
    }
  }
  void OnBrowserClosed(BrowserWindowInterface* browser) override {
    std::erase_if(hidden_, [browser](const Hidden& hidden) {
      return hidden.browser == browser;
    });
    if (asking_ == browser) {
      asking_ = nullptr;
    }
  }

  // views::WidgetObserver: a hidden window shown by something else (a link
  // opened in it) brings the rest back and ends the tray.
  void OnWidgetVisibilityChanged(views::Widget* widget, bool visible) override {
    if (visible && !restoring_) {
      ShowHiddenAndLeave();
    }
  }
  void OnWidgetDestroying(views::Widget* widget) override {
    widgets_.RemoveObservation(widget);
  }

  void OnAppTerminating() { Leave(); }

  std::vector<Hidden> hidden_;
  raw_ptr<StatusIcon> status_icon_ = nullptr;
  std::unique_ptr<ScopedKeepAlive> keep_alive_;
  raw_ptr<BrowserWindowInterface> asking_ = nullptr;
  bool restoring_ = false;
  base::ScopedObservation<BrowserCollection, BrowserCollectionObserver>
      browsers_{this};
  base::ScopedMultiSourceObservation<views::Widget, views::WidgetObserver>
      widgets_{this};
  base::CallbackListSubscription terminating_;
};

// The notice before the window goes to the tray. Its answer runs once.
class NoticeDelegate : public ui::DialogModelDelegate {
 public:
  explicit NoticeDelegate(BrowserWindowInterface* browser)
      : browser_(browser) {}

  // OK: the window goes to the tray (unless it is closing or Sumo quits).
  void Ok() {
    if (done_) {
      return;
    }
    done_ = true;
    Tray::Get()->SetAsking(nullptr);
    if (dialog_model()
            ->GetCheckboxByUniqueId(kDontShowAgainCheckbox)
            ->is_checked()) {
      g_browser_process->local_state()->SetBoolean(sumo_link::kTrayNoticePref,
                                                   false);
    }
    LOG(INFO) << "sumo link tray: notice OK";
    if (TrayApplies()) {
      // After the dialog has gone: hiding its parent window under it would
      // leave it open in a hidden window.
      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce(&NoticeDelegate::HideLater,
                                    browser_->GetWeakPtr()));
    }
  }

  // Cancel, Esc, the dialog going away: the window stays as it is.
  void Cancel() {
    if (done_) {
      return;
    }
    done_ = true;
    Tray::Get()->SetAsking(nullptr);
    LOG(INFO) << "sumo link tray: notice cancelled, window stays";
  }

  // "Turn this off in Settings": the window stays, the setting opens.
  void OpenSettings(const ui::Event& event) {
    Cancel();
    OpenSetting(browser_->GetProfile()->GetOriginalProfile());
    if (dialog_model() && dialog_model()->host()) {
      dialog_model()->host()->Close();
    }
  }

 private:
  static void HideLater(base::WeakPtr<BrowserWindowInterface> browser) {
    if (browser && TrayApplies() && !OtherWindowOnScreen(browser.get())) {
      Tray::Get()->HideWindow(browser.get());
    }
  }

  raw_ptr<BrowserWindowInterface> browser_;
  bool done_ = false;
};

void ShowNotice(BrowserWindowInterface* browser, bool has_tray) {
  auto delegate = std::make_unique<NoticeDelegate>(browser);
  NoticeDelegate* notice = delegate.get();
  std::unique_ptr<ui::DialogModel> model =
      ui::DialogModel::Builder(std::move(delegate))
          .SetTitle(has_tray ? kTitle : kNoTrayTitle)
          .AddParagraph(ui::DialogModelLabel(has_tray ? kText : kNoTrayText))
          .AddCheckbox(kDontShowAgainCheckbox,
                       ui::DialogModelLabel(u"Don't show this again"))
          .AddExtraButton(
              base::BindRepeating(&NoticeDelegate::OpenSettings,
                                  base::Unretained(notice)),
              ui::DialogModel::Button::Params()
                  .SetLabel(u"Turn this off in Settings")
                  .SetStyle(ui::ButtonStyle::kText))
          .AddOkButton(base::BindOnce(&NoticeDelegate::Ok,
                                      base::Unretained(notice)),
                       ui::DialogModel::Button::Params().SetLabel(u"OK"))
          .AddCancelButton(base::BindOnce(&NoticeDelegate::Cancel,
                                          base::Unretained(notice)),
                           ui::DialogModel::Button::Params().SetLabel(
                               u"Cancel"))
          .SetCloseActionCallback(base::BindOnce(&NoticeDelegate::Cancel,
                                                 base::Unretained(notice)))
          .SetDialogDestroyingCallback(base::BindOnce(
              &NoticeDelegate::Cancel, base::Unretained(notice)))
          .Build();
  Tray::Get()->SetAsking(browser);
  LOG(INFO) << "sumo link tray: notice shown"
            << (has_tray ? "" : " (no tray)");
  constrained_window::ShowBrowserModal(std::move(model),
                                       browser->GetWindow()->GetNativeWindow());
}

// The notice, once the desktop has said whether it has a tray.
void OnTrayKnownForNotice(base::WeakPtr<BrowserWindowInterface> browser,
                          bool has_tray) {
  if (!browser) {
    return;
  }
  Tray::Get()->SetAsking(nullptr);
  if (TrayApplies() && IsOnScreen(browser.get())) {
    ShowNotice(browser.get(), has_tray);
  }
}

}  // namespace

bool MaybeKeepInTray(BrowserWindowInterface* browser) {
  if (!TrayApplies() || sumo_close_warning::ScopedSkip::IsActive()) {
    return false;
  }
  Tray* tray = Tray::Get();
  if (tray->IsAsking(browser)) {
    return true;  // the notice is up: it decides
  }
  // Only a normal window that still has its tabs is hidden. An Incognito or
  // Tor window closes (its session must end); see OnWindowClosing.
  if (browser->GetType() != BrowserWindowInterface::TYPE_NORMAL ||
      browser->GetProfile()->IsOffTheRecord() ||
      browser->GetTabStripModel()->empty() || !IsOnScreen(browser) ||
      OtherWindowOnScreen(browser)) {
    return false;
  }
  if (LocalStateBool(sumo_link::kTrayNoticePref)) {
    tray->SetAsking(browser);
    CheckTrayHost(
        base::BindOnce(&OnTrayKnownForNotice, browser->GetWeakPtr()));
  } else {
    tray->HideWindow(browser);
  }
  return true;
}

void OnWindowClosing(BrowserWindowInterface* browser) {
  if (!TrayApplies() || OtherWindowOnScreen(browser)) {
    return;
  }
  // Windows hidden in the tray keep Sumo running already.
  Tray* tray = Tray::Get();
  if (tray->HasHidden()) {
    return;
  }
  tray->KeepRunning();
}

void StartInTray(const base::CommandLine& command_line) {
  if (!command_line.HasSwitch(switches::kNoStartupWindow) ||
      !command_line.HasSwitch(sumo_link::kStartInTraySwitch)) {
    return;
  }
  if (TrayApplies()) {
    Tray::Get()->KeepRunning(/*notice=*/false);
    return;
  }
  // The login entry outlived its setting: with no window and no tray nothing
  // would ever end this Sumo, so it ends now. The browser process shuts down
  // when its last keep-alive goes, and a start with no window never took one.
  content::GetUIThreadTaskRunner({})->PostTask(
      FROM_HERE, base::BindOnce([] {
        LOG(INFO) << "sumo link tray: started with no window and no tray to "
                     "go to, Sumo ends";
        ScopedKeepAlive keep(KeepAliveOrigin::BACKGROUND_MODE_MANAGER,
                             KeepAliveRestartOption::DISABLED);
        chrome::AttemptExit();
      }));
}

bool RestoreForLaunch(const base::CommandLine& command_line) {
  if (!kSupported) {
    return false;
  }
  Tray* tray = Tray::Get();
  if (!tray->InTray()) {
    return false;
  }
  // A launch that asks for something (a page, a new or private window, an
  // app) goes on as usual; its window brings the hidden ones back too.
  if (!command_line.GetArgs().empty()) {
    return false;
  }
  for (const char* name : {"incognito", "new-window", "app", "app-id",
                           "guest"}) {
    if (command_line.HasSwitch(name)) {
      return false;
    }
  }
  LOG(WARNING) << "sumo link tray: launched again, Sumo comes back";
  tray->Open();
  return true;
}

}  // namespace sumo_link_tray
