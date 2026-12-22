// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_update/browser_updater.h"

#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/process/launch.h"
#include "base/process/process.h"
#include "base/task/thread_pool.h"
#include "base/version.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/first_run/upgrade_util.h"
#include "chrome/browser/net/system_network_context_manager.h"
#include "chrome/browser/sumo/core/sumo_switches.h"
#include "chrome/browser/sumo/server/sumo_server_update_policy.h"
#include "chrome/browser/sumo_store/sumo_store.h"
#include "chrome/browser/sumo_update/sumo_update_config.h"
#include "chrome/installer/util/util_constants.h"
#include "net/base/load_flags.h"
#include "net/base/net_errors.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/shared_url_loader_factory.h"
#include "services/network/public/cpp/simple_url_loader.h"

namespace sumo_update {

namespace {

constexpr base::TimeDelta kCheckInterval = base::Hours(1);
constexpr base::TimeDelta kCheckTimeout = base::Seconds(30);
constexpr size_t kMaxFeedSize = 1024 * 1024;
// A small update that can't be used downloads the full installer itself
// (chrome/installer/sumo_updater): hours on a slow connection.
constexpr base::TimeDelta kDownloadTimeout = base::Hours(4);
constexpr base::TimeDelta kInstallTimeout = base::Hours(4);

constexpr base::TaskTraits kFileTraits = {
    base::MayBlock(), base::TaskPriority::USER_VISIBLE,
    base::TaskShutdownBehavior::CONTINUE_ON_SHUTDOWN};

constexpr net::NetworkTrafficAnnotationTag kTrafficAnnotation =
    net::DefineNetworkTrafficAnnotation("sumo_browser_update", R"(
    semantics {
      sender: "Sumo Update"
      description:
        "Reads the list of Sumo's newest version, and downloads the update "
        "when the user presses Update now on the About page."
      trigger:
        "At start, every hour, when the About page opens; the download only "
        "when the user asks for it."
      data: "No user data, just HTTP GET requests."
      destination: OTHER
      internal {
        contacts {
          email: "amplifiedarchitect@agentmail.to"
        }
      }
    }
    policy {
      cookies_allowed: NO
      setting: "This feature can be disabled via --disable-updates."
      policy_exception_justification:
        "Essential for keeping Sumo secure."
    })");

std::unique_ptr<network::SimpleURLLoader> MakeLoader(const GURL& url,
                                                     base::TimeDelta timeout) {
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = url;
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  std::unique_ptr<network::SimpleURLLoader> loader =
      network::SimpleURLLoader::Create(std::move(request), kTrafficAnnotation);
  loader->SetTimeoutDuration(timeout);
  loader->SetRetryOptions(
      2, network::SimpleURLLoader::RETRY_ON_NETWORK_CHANGE |
             network::SimpleURLLoader::RETRY_ON_5XX);
  return loader;
}

network::mojom::URLLoaderFactory* Network() {
  return g_browser_process->system_network_context_manager()
      ->GetURLLoaderFactory();
}

base::FilePath MakeFolder() {
  base::FilePath folder;
  return base::CreateNewTempDirectory(FILE_PATH_LITERAL("sumo_update"), &folder)
             ? folder
             : base::FilePath();
}

// Checks the download and runs it to its end. The running Sumo stays as it is:
// the new version goes beside it, and a restart brings it.
BrowserUpdater::Error VerifyAndInstall(const base::FilePath& path,
                                       const BrowserUpdate& update) {
  BrowserUpdater::Error error = BrowserUpdater::Error::kInstall;
  if (base::GetFileSize(path).value_or(0) != update.size ||
      !sumo_server::VerifyArchiveSignature(path, update.signature,
                                           PublicKey())) {
    LOG(ERROR) << "Sumo update: the download is not the signed update";
    error = BrowserUpdater::Error::kSignature;
  } else {
    base::CommandLine command_line(path);
    command_line.AppendSwitch(installer::switches::kSilent);
    base::LaunchOptions options;
    options.start_hidden = true;
    base::Process process = base::LaunchProcess(command_line, options);
    int exit_code = -1;
    if (process.IsValid() &&
        process.WaitForExitWithTimeout(kInstallTimeout, &exit_code) &&
        exit_code == 0) {
      error = BrowserUpdater::Error::kNone;
    } else {
      LOG(ERROR) << "Sumo update: the installer's exit code is " << exit_code;
    }
  }
  base::DeletePathRecursively(path.DirName());
  return error;
}

}  // namespace

// static
BrowserUpdater& BrowserUpdater::GetInstance() {
  static base::NoDestructor<BrowserUpdater> instance;
  return *instance;
}

BrowserUpdater::BrowserUpdater() = default;
BrowserUpdater::~BrowserUpdater() = default;

void BrowserUpdater::Start() {
  if (enabled_ || !UpdatesEnabled() || sumo_store::IsPackaged() ||
      base::CommandLine::ForCurrentProcess()->HasSwitch("disable-updates")) {
    return;
  }
  enabled_ = true;
  timer_.Start(FROM_HERE, kCheckInterval, this, &BrowserUpdater::Check);
  Check();
}

void BrowserUpdater::Stop() {
  enabled_ = false;
  timer_.Stop();
  weak_factory_.InvalidateWeakPtrs();
  loader_.reset();
}

void BrowserUpdater::Check() {
  if (!enabled_ || state_ == State::kChecking ||
      state_ == State::kDownloading || state_ == State::kInstalling ||
      state_ == State::kReady) {
    return;
  }
  SetState(State::kChecking);
  // An update that was installed earlier may only wait for a restart.
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, kFileTraits,
      base::BindOnce(&upgrade_util::IsUpdatePendingRestart),
      base::BindOnce(&BrowserUpdater::OnPendingRestartChecked,
                     weak_factory_.GetWeakPtr()));
}

void BrowserUpdater::OnPendingRestartChecked(bool pending) {
  if (pending) {
    SetState(State::kReady);
    return;
  }
  GURL url;
#if BUILDFLAG(SUMO_OFFICIAL_BUILD)
  url = GURL(kAppcastUrl);
#endif
  // The update tests' own feed; an update is checked against Sumo's key
  // wherever it comes from.
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (command_line.HasSwitch(sumo::kSparkleUrl)) {
    url = GURL(command_line.GetSwitchValueASCII(sumo::kSparkleUrl));
  }
  loader_ = MakeLoader(url, kCheckTimeout);
  loader_->DownloadToString(
      Network(),
      base::BindOnce(&BrowserUpdater::OnFeed, weak_factory_.GetWeakPtr()),
      kMaxFeedSize);
}

void BrowserUpdater::OnFeed(std::optional<std::string> xml) {
  const int net_error = loader_->NetError();
  loader_.reset();
  if (!xml) {
    LOG(ERROR) << "Sumo update: no answer, " << net::ErrorToString(net_error);
    SetState(State::kFailed, Error::kCheck);
    return;
  }
  std::optional<BrowserUpdate> update;
  switch (ReadFeed(*xml, base::Version(FeedVersion()), update)) {
    case FeedResult::kUpdate:
      update_ = std::move(update);
      SetState(State::kAvailable);
      return;
    case FeedResult::kUpToDate:
      update_.reset();
      SetState(State::kUpToDate);
      return;
    case FeedResult::kUnreadable:
      LOG(ERROR) << "Sumo update: the feed can't be read";
      SetState(State::kFailed, Error::kCheck);
      return;
  }
}

void BrowserUpdater::DownloadAndInstall() {
  if (!enabled_ || !update_ ||
      (state_ != State::kAvailable && state_ != State::kFailed)) {
    return;
  }
  progress_ = 0;
  SetState(State::kDownloading);
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, kFileTraits, base::BindOnce(&MakeFolder),
      base::BindOnce(&BrowserUpdater::OnFolder, weak_factory_.GetWeakPtr()));
}

void BrowserUpdater::OnFolder(base::FilePath folder) {
  if (folder.empty()) {
    LOG(ERROR) << "Sumo update: no folder for the download";
    SetState(State::kFailed, Error::kDownload);
    return;
  }
  folder_ = std::move(folder);
  loader_ = MakeLoader(update_->url, kDownloadTimeout);
  loader_->SetOnDownloadProgressCallback(base::BindRepeating(
      &BrowserUpdater::OnProgress, weak_factory_.GetWeakPtr()));
  loader_->DownloadToFile(
      Network(),
      base::BindOnce(&BrowserUpdater::OnDownloaded, weak_factory_.GetWeakPtr()),
      folder_.Append(FILE_PATH_LITERAL("SumoUpdate.exe")), update_->size);
}

void BrowserUpdater::OnProgress(uint64_t done) {
  const int progress = Percent(done, update_->size);
  if (progress != progress_) {
    progress_ = progress;
    observers_.Notify(&Observer::OnBrowserUpdaterChanged);
  }
}

void BrowserUpdater::OnDownloaded(base::FilePath path) {
  const int net_error = loader_->NetError();
  loader_.reset();
  if (path.empty()) {
    LOG(ERROR) << "Sumo update: the download stopped, "
               << net::ErrorToString(net_error);
    base::ThreadPool::PostTask(FROM_HERE, kFileTraits,
                               base::GetDeletePathRecursivelyCallback(folder_));
    SetState(State::kFailed, Error::kDownload);
    return;
  }
  SetState(State::kInstalling);
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, kFileTraits,
      base::BindOnce(&VerifyAndInstall, path, *update_),
      base::BindOnce(&BrowserUpdater::OnInstalled, weak_factory_.GetWeakPtr()));
}

void BrowserUpdater::OnInstalled(Error error) {
  if (error == Error::kNone) {
    // The installer wrote the new version, which UpgradeDetector watches: it
    // puts "Restart to update" in the toolbar.
    SetState(State::kReady);
  } else {
    SetState(State::kFailed, error);
  }
}

void BrowserUpdater::SetState(State state, Error error) {
  state_ = state;
  error_ = error;
  observers_.Notify(&Observer::OnBrowserUpdaterChanged);
}

void BrowserUpdater::AddObserver(Observer* observer) {
  observers_.AddObserver(observer);
}

void BrowserUpdater::RemoveObserver(Observer* observer) {
  observers_.RemoveObserver(observer);
}

}  // namespace sumo_update
