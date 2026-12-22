// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/ui/sumo_notices/sumo_notices_service.h"

#include <algorithm>
#include <array>
#include <string_view>
#include <utility>

#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/json/values_util.h"
#include "base/logging.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/single_thread_task_runner.h"
#include "base/values.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/media/webrtc/media_capture_devices_dispatcher.h"
#include "chrome/browser/media/webrtc/media_stream_capture_indicator.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sumo/core/sumo_constants.h"
#include "chrome/browser/sumo_update/sumo_update_config.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/views/sumo_notices/sumo_notice_popup_view.h"
#include "components/prefs/pref_service.h"
#include "components/prefs/scoped_user_pref_update.h"
#include "components/tabs/public/tab_interface.h"
#include "content/public/browser/web_contents.h"
#include "net/base/load_flags.h"
#include "net/base/url_util.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/data_decoder/public/cpp/decode_image.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "skia/ext/image_operations.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/base/base_window.h"
#include "ui/base/idle/idle.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/display/screen.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/gfx/image/image_skia_operations.h"
#include "ui/views/widget/widget.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>

#include <dwmapi.h>
#include <shellapi.h>

#include "ui/views/win/hwnd_util.h"
#else
#include "chrome/browser/fullscreen.h"
#endif

namespace sumo_notices {

namespace {

constexpr base::TimeDelta kFirstFetchDelay = base::Minutes(2);
constexpr base::TimeDelta kFetchInterval = base::Hours(6);
constexpr base::TimeDelta kTickInterval = base::Minutes(1);
constexpr base::TimeDelta kTestFetchDelay = base::Seconds(2);
constexpr base::TimeDelta kTestFetchInterval = base::Seconds(5);
constexpr base::TimeDelta kTestTickInterval = base::Seconds(2);
constexpr base::TimeDelta kWatchInterval = base::Milliseconds(500);
// The user counts as away after a minute with no input.
constexpr int kAwaySeconds = 60;
constexpr size_t kMaxSignatureSize = 1024;
// The decoded thumbnail (pixels), before it is cut to 50x50.
constexpr uint64_t kMaxDecodedImageBytes = 4 * 1024 * 1024;
constexpr int kThumbnailSize = 50;

constexpr net::NetworkTrafficAnnotationTag kTrafficAnnotation =
    net::DefineNetworkTrafficAnnotation("sumo_notices", R"(
      semantics {
        sender: "Sumo notifications"
        description:
          "Downloads the list of short notices from Amplified Architect (a new "
          "Sumo version, a new episode or course) that Sumo shows at most once "
          "every few days. Every install downloads the same public file; which "
          "notice to show is decided on the device."
        trigger: "Two minutes after the browser starts, then every 6 hours."
        data: "None: a plain GET of a public file, no cookies."
        destination: OTHER
        destination_other: "Amplified Architect's update server."
        user_data { type: NONE }
        last_reviewed: "2026-12-11"
      }
      policy {
        cookies_allowed: NO
        setting:
          "Settings > Advanced > Sumo notifications. On only in Sumo's "
          "official build; a build from the source never runs it."
        policy_exception_justification: "Not implemented."
      })");

// A launch for automation: the agents' browsers, tests, headless runs. A
// popup there would get in the way of whatever drives the browser. (Sumo's
// own agent server starts its DevTools port itself, not with this switch.)
bool StartedForAutomation(const base::CommandLine& command_line) {
  for (const char* name : {"remote-debugging-port", "remote-debugging-pipe",
                           "headless", "enable-automation", "test-type"}) {
    if (command_line.HasSwitch(name)) {
      return true;
    }
  }
  return false;
}

#if BUILDFLAG(IS_WIN)
struct CoverSearch {
  RECT monitor;
  bool found = false;
};

// One top-level window, front to back: does it cover the whole monitor like a
// full-screen game or video? Maximized windows (which leave the taskbar),
// click-through overlays, tool windows and the desktop do not count.
BOOL CALLBACK FindCoveringWindow(HWND hwnd, LPARAM param) {
  auto* search = reinterpret_cast<CoverSearch*>(param);
  if (!::IsWindowVisible(hwnd) || ::IsIconic(hwnd) || ::IsZoomed(hwnd)) {
    return TRUE;
  }
  BOOL cloaked = FALSE;
  if (SUCCEEDED(::DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked,
                                        sizeof(cloaked))) &&
      cloaked) {
    return TRUE;
  }
  const LONG ex_style = ::GetWindowLong(hwnd, GWL_EXSTYLE);
  if (ex_style & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)) {
    return TRUE;
  }
  std::array<wchar_t, 32> class_name = {};
  const int length =
      ::GetClassNameW(hwnd, class_name.data(), class_name.size());
  const std::wstring_view name(class_name.data(),
                               length > 0 ? static_cast<size_t>(length) : 0);
  if (name == L"Progman" || name == L"WorkerW") {
    return TRUE;
  }
  RECT rect;
  if (!::GetWindowRect(hwnd, &rect)) {
    return TRUE;
  }
  const RECT& m = search->monitor;
  if (rect.left > m.left || rect.top > m.top || rect.right < m.right ||
      rect.bottom < m.bottom) {
    return TRUE;
  }
  // A window that covers the monitor but keeps a resizable frame is a big
  // normal window, not full screen (the test Chromium's own check uses).
  const LONG style = ::GetWindowLong(hwnd, GWL_STYLE);
  if (style & (WS_DLGFRAME | WS_THICKFRAME)) {
    return TRUE;
  }
  search->found = true;
  return FALSE;
}

#endif  // BUILDFLAG(IS_WIN)

// What is full screen, or "" when nothing is: a Sumo window; Windows' own
// signal (a full-screen app, an exclusive-mode game or a presentation: what
// holds Windows' own notifications back); any visible window covering the
// whole monitor the popup would show on. `windows_state` false skips Windows'
// signal (the test feed: on the smoke test's invisible desktop it always reads
// busy).
std::string FullScreenReason(gfx::NativeWindow window, bool windows_state) {
  bool sumo = false;
  GlobalBrowserCollection::GetInstance()->ForEach(
      [&](BrowserWindowInterface* browser) {
        sumo = browser->GetWindow() && browser->GetWindow()->IsFullscreen();
        return !sumo;
      });
  if (sumo) {
    return "a Sumo window is full screen";
  }
#if BUILDFLAG(IS_WIN)
  QUERY_USER_NOTIFICATION_STATE state = {};
  if (windows_state && SUCCEEDED(::SHQueryUserNotificationState(&state)) &&
      (state == QUNS_BUSY || state == QUNS_RUNNING_D3D_FULL_SCREEN ||
       state == QUNS_PRESENTATION_MODE)) {
    return "Windows reports a full-screen app or presentation (state " +
           base::NumberToString(static_cast<int>(state)) + ")";
  }
  HWND hwnd = window ? views::HWNDForNativeWindow(window) : nullptr;
  MONITORINFO info = {sizeof(info)};
  if (!hwnd ||
      !::GetMonitorInfo(::MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST),
                        &info)) {
    return "the monitor is unknown";  // Stay quiet.
  }
  CoverSearch search{info.rcMonitor};
  ::EnumWindows(&FindCoveringWindow, reinterpret_cast<LPARAM>(&search));
  return search.found ? "a window covers the whole monitor" : std::string();
#else
  return windows_state && ::IsFullScreenMode() ? "an app is full screen"
                                               : std::string();
#endif
}

// A normal window of a regular profile: never Incognito, Tor, guest, an app
// or a popup window.
bool IsEligibleBrowser(BrowserWindowInterface* browser) {
  return browser && !browser->IsDeleteScheduled() && browser->GetWindow() &&
         browser->GetType() == BrowserWindowInterface::TYPE_NORMAL &&
         browser->GetProfile() && browser->GetProfile()->IsRegularProfile();
}

const char* ResultName(PopupResult result) {
  switch (result) {
    case PopupResult::kClicked:
      return "clicked";
    case PopupResult::kDismissed:
      return "dismissed";
    case PopupResult::kTurnOff:
      return "turn off";
    case PopupResult::kTimedOut:
      return "timed out";
    case PopupResult::kHidden:
      return "hidden";
  }
  return "?";
}

// The thumbnail: the image's centre square at 50x50 DIPs.
gfx::ImageSkia MakeThumbnail(const SkBitmap& bitmap) {
  if (bitmap.drawsNothing()) {
    return gfx::ImageSkia();
  }
  const int side = std::min(bitmap.width(), bitmap.height());
  SkBitmap square;
  if (!bitmap.extractSubset(
          &square, SkIRect::MakeXYWH((bitmap.width() - side) / 2,
                                     (bitmap.height() - side) / 2, side,
                                     side))) {
    return gfx::ImageSkia();
  }
  return gfx::ImageSkiaOperations::CreateResizedImage(
      gfx::ImageSkia::CreateFrom1xBitmap(square),
      skia::ImageOperations::RESIZE_BEST,
      gfx::Size(kThumbnailSize, kThumbnailSize));
}

}  // namespace

// static
SumoNoticesService* SumoNoticesService::GetInstance() {
  static base::NoDestructor<SumoNoticesService> instance;
  return instance.get();
}

SumoNoticesService::SumoNoticesService() = default;
SumoNoticesService::~SumoNoticesService() = default;

void SumoNoticesService::Start() {
  if (started_) {
    return;
  }
  started_ = true;
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (command_line.HasSwitch(kTestUrlSwitch)) {
    catalog_url_ = GURL(command_line.GetSwitchValueASCII(kTestUrlSwitch));
    if (!catalog_url_.is_valid() || !catalog_url_.SchemeIsHTTPOrHTTPS()) {
      LOG(WARNING) << "sumo notices: bad --" << kTestUrlSwitch;
      return;
    }
    test_feed_ = true;
  } else {
    if (StartedForAutomation(command_line)) {
      return;
    }
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
    catalog_url_ = GURL(sumo_update::kNoticesCatalogUrl);
#endif
    if (!catalog_url_.is_valid() || !sumo_update::UpdatesEnabled()) {
      return;
    }
  }

  PrefService* local_state = g_browser_process->local_state();
  if (local_state->GetTime(kFirstRunPref).is_null()) {
    local_state->SetTime(kFirstRunPref, base::Time::Now());
  }
  first_fetch_.Start(FROM_HERE, test_feed_ ? kTestFetchDelay : kFirstFetchDelay,
                     base::BindOnce(&SumoNoticesService::FetchCatalog,
                                    weak_factory_.GetWeakPtr()));
  fetch_timer_.Start(FROM_HERE,
                     test_feed_ ? kTestFetchInterval : kFetchInterval,
                     base::BindRepeating(&SumoNoticesService::FetchCatalog,
                                         weak_factory_.GetWeakPtr()));
  tick_timer_.Start(FROM_HERE, test_feed_ ? kTestTickInterval : kTickInterval,
                    base::BindRepeating(&SumoNoticesService::Tick,
                                        weak_factory_.GetWeakPtr()));
  LOG(INFO) << "sumo notices: on, catalog " << catalog_url_.spec()
            << (test_feed_ ? " (test feed)" : "");
}

void SumoNoticesService::FetchCatalog() {
  if (loader_ || g_browser_process->IsShuttingDown()) {
    return;
  }
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = catalog_url_;
  request->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  loader_ = network::SimpleURLLoader::Create(std::move(request),
                                             kTrafficAnnotation);
  loader_->DownloadToString(
      g_browser_process->shared_url_loader_factory().get(),
      base::BindOnce(&SumoNoticesService::OnCatalog,
                     weak_factory_.GetWeakPtr()),
      kMaxCatalogBytes);
}

void SumoNoticesService::OnCatalog(std::optional<std::string> body) {
  loader_.reset();
  if (!body) {
    if (!test_feed_) {
      LOG(WARNING) << "sumo notices: catalog fetch failed";
    }
    return;
  }
  // The test pusher on this machine is read as it is; anything else must be
  // signed with one of the official notices keys.
  if (test_feed_ && net::IsLocalhost(catalog_url_)) {
    UseCatalog(*body);
    return;
  }
  if (PublicKeys().empty()) {
    LOG(WARNING) << "sumo notices: no key to check a remote catalog; ignored";
    return;
  }
  pending_body_ = std::move(*body);
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL(catalog_url_.spec() + ".sig");
  request->load_flags = net::LOAD_BYPASS_CACHE | net::LOAD_DISABLE_CACHE;
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  loader_ = network::SimpleURLLoader::Create(std::move(request),
                                             kTrafficAnnotation);
  loader_->DownloadToString(
      g_browser_process->shared_url_loader_factory().get(),
      base::BindOnce(&SumoNoticesService::OnSignature,
                     weak_factory_.GetWeakPtr()),
      kMaxSignatureSize);
}

void SumoNoticesService::OnSignature(std::optional<std::string> signature) {
  loader_.reset();
  std::string sig = signature.value_or(std::string());
  std::erase_if(sig, [](char c) { return c == '\n' || c == '\r'; });
  const std::string body = std::move(pending_body_);
  pending_body_.clear();
  if (!VerifySignatureByAny(body, sig, PublicKeys())) {
    LOG(ERROR) << "sumo notices: catalog signature invalid; ignored";
    return;
  }
  // A signed catalog older than the newest one read is an old one played back
  // (to hide new notices): refused. The same catalog again is read as usual.
  PrefService* local_state = g_browser_process->local_state();
  const std::optional<int64_t> serial = ParseCatalogSerial(body);
  if (!serial || *serial < local_state->GetInt64(kSerialPref)) {
    LOG(ERROR) << "sumo notices: catalog serial "
               << (serial ? base::NumberToString(*serial) : "missing")
               << " is older than " << local_state->GetInt64(kSerialPref)
               << "; ignored";
    return;
  }
  if (UseCatalog(body)) {
    local_state->SetInt64(kSerialPref, *serial);
  }
}

bool SumoNoticesService::UseCatalog(const std::string& body) {
  std::optional<std::vector<Notice>> notices = ParseCatalog(body);
  if (!notices) {
    LOG(WARNING) << "sumo notices: the catalog is not a notice list; ignored";
    return false;
  }
  if (notices->size() != catalog_.size() ||
      !std::ranges::equal(*notices, catalog_, {}, &Notice::id, &Notice::id)) {
    LOG(INFO) << "sumo notices: catalog has " << notices->size()
              << " notice(s)";
  }
  catalog_ = std::move(*notices);
  return true;
}

PickContext SumoNoticesService::MakePickContext() const {
  PrefService* local_state = g_browser_process->local_state();
  PickContext context;
  context.now = base::Time::Now();
  context.first_run = local_state->GetTime(kFirstRunPref);
  const base::Time last_shown = local_state->GetTime(kLastShownPref);
  if (!last_shown.is_null()) {
    context.last_shown = last_shown;
  }
  context.interval =
      base::Days(std::clamp(local_state->GetInteger(kIntervalDaysPref), 1, 30));
  context.current_version = base::Version(sumo_update::FeedVersion());
  for (const auto [id, value] : local_state->GetDict(kHistoryPref)) {
    context.shown_ids.insert(id);
  }
  context.ignore_pacing = test_feed_;
  return context;
}

std::string SumoNoticesService::BlockReason(
    BrowserWindowInterface* browser) const {
  if (!IsEligibleBrowser(browser)) {
    return "no regular Sumo window in use (Incognito, Tor, guest or none)";
  }
  if (!browser->GetWindow()->IsActive()) {
    return "Sumo is not the window in use";
  }
  if (!test_feed_ && ui::CalculateIdleTime() >= kAwaySeconds) {
    return "the user is away";
  }
  if (std::string full_screen = FullScreenReason(
          browser->GetWindow()->GetNativeWindow(), !test_feed_);
      !full_screen.empty()) {
    return "full screen: " + full_screen;
  }
  tabs::TabInterface* tab = browser->GetActiveTabInterface();
  content::WebContents* contents = tab ? tab->GetContents() : nullptr;
  if (contents) {
    if (contents->IsCurrentlyAudible() ||
        contents->HasPictureInPictureVideo()) {
      return "the tab in use is playing sound or video";
    }
    if (MediaCaptureDevicesDispatcher::GetInstance()
            ->GetMediaStreamCaptureIndicator()
            ->IsCapturingUserMedia(contents)) {
      return "the tab in use is in a call";
    }
  }
  return std::string();
}

void SumoNoticesService::Tick() {
  if (popup_open_ || decoding_ || g_browser_process->IsShuttingDown()) {
    return;
  }
  PrefService* local_state = g_browser_process->local_state();
  if (!local_state->GetBoolean(kEnabledPref)) {
    return;
  }
  const std::optional<size_t> index = PickNotice(catalog_, MakePickContext());
  if (!index) {
    return;
  }
  BrowserWindowInterface* browser =
      GlobalBrowserCollection::GetInstance()->GetLastActiveBrowser();
  const std::string reason = BlockReason(browser);
  if (reason != last_block_reason_) {
    last_block_reason_ = reason;
    if (!reason.empty()) {
      LOG(INFO) << "sumo notices: waiting: " << reason;
    }
  }
  if (!reason.empty()) {
    return;
  }
  const Notice& notice = catalog_[*index];
  if (notice.image.empty()) {
    ShowPopup(notice, browser, SkBitmap());
    return;
  }
  // The thumbnail is decoded in the sandboxed image decoder.
  decoding_ = true;
  data_decoder::DecodeImageIsolated(
      base::as_byte_span(notice.image), data_decoder::mojom::ImageCodec::kDefault,
      /*shrink_to_fit=*/false, kMaxDecodedImageBytes, gfx::Size(),
      base::BindOnce(&SumoNoticesService::OnImageDecoded,
                     weak_factory_.GetWeakPtr(), notice.id,
                     browser->GetWeakPtr()));
}

void SumoNoticesService::OnImageDecoded(
    std::string notice_id,
    base::WeakPtr<BrowserWindowInterface> browser,
    const SkBitmap& bitmap) {
  decoding_ = false;
  auto it = std::ranges::find(catalog_, notice_id, &Notice::id);
  // Time has passed: check the moment again.
  if (it == catalog_.end() || popup_open_ ||
      !BlockReason(browser.get()).empty()) {
    return;
  }
  if (bitmap.drawsNothing()) {
    LOG(WARNING) << "sumo notices: " << notice_id
                 << ": image not decoded; shown as text";
  }
  ShowPopup(*it, browser.get(), bitmap);
}

void SumoNoticesService::ShowPopup(const Notice& notice,
                                   BrowserWindowInterface* browser,
                                   const SkBitmap& thumbnail) {
  gfx::NativeWindow window = browser->GetWindow()->GetNativeWindow();
  views::Widget* browser_widget = views::Widget::GetWidgetForNativeWindow(window);
  if (!browser_widget) {
    return;
  }
  const gfx::Rect work_area =
      display::Screen::Get()->GetDisplayNearestWindow(window).work_area();
  shown_notice_ = notice;
  shown_browser_ = browser->GetWeakPtr();
  RecordShown(notice.id);
  popup_open_ = true;
  LOG(INFO) << "sumo notices: showing " << notice.id;
  popup_ = SumoNoticePopup::Show(
      browser_widget->GetNativeView(), work_area, notice.title, notice.text,
      MakeThumbnail(thumbnail),
      base::BindOnce(&SumoNoticesService::OnPopupClosed,
                     weak_factory_.GetWeakPtr()));
  watch_timer_.Start(FROM_HERE, kWatchInterval,
                     base::BindRepeating(&SumoNoticesService::WatchPopup,
                                         weak_factory_.GetWeakPtr()));
}

void SumoNoticesService::WatchPopup() {
  if (!popup_) {
    watch_timer_.Stop();
    return;
  }
  BrowserWindowInterface* browser = shown_browser_.get();
  const std::string full_screen = FullScreenReason(
      browser && browser->GetWindow() ? browser->GetWindow()->GetNativeWindow()
                                      : gfx::NativeWindow(),
      !test_feed_);
  if (!full_screen.empty()) {
    LOG(INFO) << "sumo notices: went full screen (" << full_screen
              << "); popup closed";
    popup_->Finish(PopupResult::kHidden);
  }
}

void SumoNoticesService::OnPopupClosed(PopupResult result) {
  popup_open_ = false;
  watch_timer_.Stop();
  LOG(INFO) << "sumo notices: " << shown_notice_.id << " "
            << ResultName(result);
  GURL url;
  if (result == PopupResult::kClicked) {
    url = shown_notice_.link;
  } else if (result == PopupResult::kTurnOff) {
    url = GURL(std::string("chrome-extension://") + sumo::kAgentExtensionId +
               kSettingPath);
  }
  if (url.is_valid()) {
    // After the widget has finished closing.
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&SumoNoticesService::Open,
                                  weak_factory_.GetWeakPtr(), url));
  }
}

void SumoNoticesService::Open(const GURL& url) {
  BrowserWindowInterface* browser = shown_browser_.get();
  if (!IsEligibleBrowser(browser)) {
    browser = GlobalBrowserCollection::GetInstance()->GetLastActiveBrowser();
    if (!IsEligibleBrowser(browser)) {
      return;
    }
  }
  NavigateParams params(browser, url, ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
  params.disposition = WindowOpenDisposition::kNewForegroundTab;
  params.window_action = NavigateParams::WindowAction::kShowWindow;
  Navigate(&params);
}

void SumoNoticesService::RecordShown(const std::string& id) {
  PrefService* local_state = g_browser_process->local_state();
  const base::Time now = base::Time::Now();
  {
    ScopedDictPrefUpdate update(local_state, kHistoryPref);
    update->Set(id, base::TimeToValue(now));
    // Bounded: the oldest entries go first.
    while (update->size() > kMaxHistory) {
      std::string oldest;
      base::Time oldest_time = base::Time::Max();
      for (const auto [key, value] : *update) {
        const base::Time t = base::ValueToTime(value).value_or(base::Time());
        if (t < oldest_time) {
          oldest_time = t;
          oldest = key;
        }
      }
      update->Remove(oldest);
    }
  }
  local_state->SetTime(kLastShownPref, now);
}

}  // namespace sumo_notices
