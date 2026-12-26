// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_link/sumo_link_manager.h"

#include <utility>

#include "base/base_paths.h"
#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/hash/hash.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/path_service.h"
#include "base/process/launch.h"
#include "base/process/process.h"
#include "base/process/process_handle.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/thread_pool.h"
#include "base/threading/platform_thread.h"
#include "base/time/time.h"
#include "build/build_config.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/net/system_network_context_manager.h"
#include "chrome/browser/sumo_link/sumo_link_prefs.h"
#include "chrome/common/chrome_paths.h"
#include "chrome/common/chrome_switches.h"
#include "components/prefs/pref_service.h"
#include "net/base/load_flags.h"
#include "net/http/http_request_headers.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/simple_url_loader.h"
#include "url/gurl.h"

#if BUILDFLAG(IS_WIN)
#include <windows.h>

#include "base/win/registry.h"
#include "chrome/browser/sumo_store/sumo_store.h"
#else
#include <errno.h>
#include <signal.h>
#endif
#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_MAC)
#include "base/environment.h"
#endif
#if BUILDFLAG(IS_LINUX)
#include "base/nix/xdg_util.h"
#include "base/process/kill.h"
#endif
#if BUILDFLAG(IS_MAC)
#include "base/apple/foundation_util.h"
#include "base/strings/escape.h"
#endif

namespace sumo_link {

namespace {

#if BUILDFLAG(IS_WIN)
using RunKey = std::wstring;
constexpr wchar_t kRunKey[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr wchar_t kLoginValue[] = L"Sumo";
// Sumo starts itself at login now; the helper's own entry is removed.
constexpr wchar_t kHelperRunValue[] = L"SumoLink";
constexpr char kLinkExe[] = "sumo-link.exe";
constexpr char kTorExe[] = "tor.exe";
#else
using RunKey = base::FilePath;
#if BUILDFLAG(IS_MAC)
constexpr char kLoginName[] = "com.amplifiedarchitect.sumo.login";
constexpr char kLoginSuffix[] = ".plist";
#else
constexpr char kLoginName[] = "sumo";
constexpr char kLoginSuffix[] = ".desktop";
constexpr char kHelperDesktopFile[] = "sumo-link.desktop";
#endif
constexpr char kLinkExe[] = "sumo-link";
constexpr char kTorExe[] = "tor";
#endif
// sumo-link writes control.json right after it listens (before tor starts).
constexpr base::TimeDelta kControlWait = base::Seconds(30);

net::NetworkTrafficAnnotationTag ControlTrafficAnnotation() {
  return net::DefineNetworkTrafficAnnotation("sumo_link_control", R"(
    semantics {
      sender: "SumoLink"
      description:
        "Asks this computer's SumoLink helper (sumo-link.exe) to stop when "
        "the user turns SumoLink off."
      trigger: "The SumoLink switch in Settings > Advanced is turned off."
      data: "No user data: an HTTP POST to localhost with the helper's token."
      destination: LOCAL
    }
    policy {
      cookies_allowed: NO
      setting: "Settings > Advanced > SumoLink."
      policy_exception_justification: "Local helper control only."
    })");
}

struct Paths {
  base::FilePath exe;
  base::FilePath tor;
  base::FilePath data;
};

// sumo-link.exe and tor.exe sit next to chrome.dll (DIR_ASSETS), its data in
// <User Data>\Sumo Link.
std::optional<Paths> GetPaths() {
  base::FilePath assets;
  base::FilePath user_data;
  if (!base::PathService::Get(base::DIR_ASSETS, &assets) ||
      !base::PathService::Get(chrome::DIR_USER_DATA, &user_data)) {
    return std::nullopt;
  }
  return Paths{assets.AppendASCII("SumoLink").AppendASCII(kLinkExe),
               assets.AppendASCII("SumoTor").AppendASCII(kTorExe),
               user_data.AppendASCII("Sumo Link")};
}

base::CommandLine RunCommand(const Paths& p) {
  base::CommandLine cmd(p.exe);
  cmd.AppendArg("run");
  cmd.AppendArg("--data");
  cmd.AppendArgPath(p.data);
  cmd.AppendArg("--tor");
  cmd.AppendArgPath(p.tor);
  // The helper stops when this browser is gone, however it ends: nothing of
  // Sumo runs after Quit.
  cmd.AppendArg("--owner");
  cmd.AppendArg(base::NumberToString(base::GetCurrentProcId()));
  return cmd;
}

std::optional<ControlInfo> ReadControl(const base::FilePath& data) {
  std::string json;
  if (!base::ReadFileToStringWithMaxSize(data.AppendASCII("control.json"),
                                         &json, 64 * 1024)) {
    return std::nullopt;
  }
  return ParseControlInfo(json);
}

bool ProcessAlive(int pid) {
#if BUILDFLAG(IS_WIN)
  base::Process p = base::Process::Open(static_cast<base::ProcessId>(pid));
  if (!p.IsValid()) {
    return false;
  }
  int code = 0;
  return !p.WaitForExitWithTimeout(base::TimeDelta(), &code);
#else
  // The helper is no child of this browser once it outlived one: ask the kernel.
  return ::kill(static_cast<pid_t>(pid), 0) == 0 || errno == EPERM;
#endif
}

#if BUILDFLAG(IS_LINUX)
// `exe` as the login entry must name it: a program inside an AppImage's mount
// is gone after this run, so the AppImage file itself. APPIMAGE alone proves
// nothing, a Sumo started by another program's AppImage inherits that one's.
base::FilePath AppImageOr(const base::FilePath& exe) {
  std::unique_ptr<base::Environment> env = base::Environment::Create();
  const base::FilePath image(env->GetVar("APPIMAGE").value_or(std::string()));
  const base::FilePath mount(env->GetVar("APPDIR").value_or(std::string()));
  return image.IsAbsolute() && mount.IsAbsolute() && mount.IsParent(exe) ? image
                                                                         : exe;
}
#endif

#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_MAC)
// One entry per data folder, so two installs keep one each.
std::string LoginFile() {
  const base::CommandLine& current = *base::CommandLine::ForCurrentProcess();
  if (!current.HasSwitch(switches::kUserDataDir)) {
    return base::StrCat({kLoginName, kLoginSuffix});
  }
  return base::StrCat(
      {kLoginName, "-",
       base::NumberToString(base::PersistentHash(
           current.GetSwitchValuePath(switches::kUserDataDir)
               .AsUTF8Unsafe())),
       kLoginSuffix});
}
#endif

// The login entry starts Sumo itself with no window: it goes to the system
// tray (sumo_link_tray::StartInTray), or on a Mac keeps running as any app
// does. With the data folder this Sumo was given: without it a second install
// would open the first one's profile.
base::CommandLine LoginCommand() {
  base::FilePath exe;
  base::PathService::Get(base::FILE_EXE, &exe);
#if BUILDFLAG(IS_LINUX)
  exe = AppImageOr(exe);
#endif
  base::CommandLine cmd(exe);
  cmd.AppendSwitch(switches::kNoStartupWindow);
#if !BUILDFLAG(IS_MAC)
  cmd.AppendSwitch(kStartInTraySwitch);
#endif
  const base::CommandLine& current = *base::CommandLine::ForCurrentProcess();
  if (current.HasSwitch(switches::kUserDataDir)) {
    cmd.AppendSwitchPath(switches::kUserDataDir,
                         current.GetSwitchValuePath(switches::kUserDataDir));
  }
  return cmd;
}

#if BUILDFLAG(IS_WIN)
// One entry per data folder, so two installs keep one each.
std::wstring LoginValue() {
  const base::CommandLine& current = *base::CommandLine::ForCurrentProcess();
  if (!current.HasSwitch(switches::kUserDataDir)) {
    return kLoginValue;
  }
  return base::StrCat(
      {kLoginValue, L" ",
       base::NumberToWString(base::PersistentHash(
           current.GetSwitchValuePath(switches::kUserDataDir)
               .AsUTF8Unsafe()))});
}

// Blocking. Writes the login entry, or removes it when `command` is null.
void SetLoginEntry(const std::wstring& key,
                   const std::wstring& value,
                   std::optional<base::CommandLine> command) {
  base::win::RegKey run(HKEY_CURRENT_USER, key.c_str(),
                        KEY_SET_VALUE | KEY_QUERY_VALUE);
  if (!run.Valid()) {
    return;
  }
  if (run.HasValue(kHelperRunValue)) {
    run.DeleteValue(kHelperRunValue);
  }
  if (!command) {
    if (run.HasValue(value.c_str())) {
      run.DeleteValue(value.c_str());
    }
  } else if (run.WriteValue(value.c_str(),
                            command->GetCommandLineString().c_str()) !=
             ERROR_SUCCESS) {
    LOG(WARNING) << "sumo-link: could not write the login entry";
  }
}
#elif BUILDFLAG(IS_LINUX)
// One argument of an Exec line (Desktop Entry spec, "The Exec key"): quoted,
// ", `, $ and \ escaped by a backslash and % doubled (a field code otherwise).
// The file's string escapes are undone before that quoting is read, so every
// backslash is written twice (a literal \ becomes four).
std::string DesktopArg(const std::string& arg) {
  std::string out = "\"";
  for (char c : arg) {
    if (c == '"' || c == '`' || c == '$') {
      out += "\\\\";
      out += c;
    } else if (c == '\\') {
      out += "\\\\\\\\";
    } else if (c == '%') {
      out += "%%";
    } else if (c == '\n') {
      out += "\\n";
    } else {
      out += c;
    }
  }
  return out + "\"";
}

// Blocking. Writes the login entry (an XDG autostart file), or removes it
// when `command` is null.
void SetLoginEntry(const base::FilePath& dir,
                   const std::string& file,
                   std::optional<base::CommandLine> command) {
  base::DeleteFile(dir.AppendASCII(kHelperDesktopFile));
  if (!command) {
    base::DeleteFile(dir.AppendASCII(file));
    return;
  }
  std::string exec;
  for (const std::string& arg : command->argv()) {
    exec += (exec.empty() ? "" : " ") + DesktopArg(arg);
  }
  const std::string entry =
      "[Desktop Entry]\n"
      "Type=Application\n"
      "Name=Sumo\n"
      "Exec=" + exec + "\n"
      "Terminal=false\n"
      "X-GNOME-Autostart-enabled=true\n";
  if (!base::CreateDirectory(dir) ||
      !base::WriteFile(dir.AppendASCII(file), entry)) {
    LOG(WARNING) << "sumo-link: could not write the login entry";
  }
}

base::FilePath DefaultAutostartDir() {
  std::unique_ptr<base::Environment> env = base::Environment::Create();
  return base::nix::GetXDGDirectory(env.get(), base::nix::kXdgConfigHomeEnvVar,
                                    base::nix::kDotConfigDir)
      .AppendASCII("autostart");
}

#endif  // BUILDFLAG(IS_LINUX)

#if BUILDFLAG(IS_MAC)
// Blocking. Writes the login entry (a LaunchAgent, which macOS reads at the
// next sign-in), or removes it when `command` is null.
void SetLoginEntry(const base::FilePath& dir,
                   const std::string& file,
                   std::optional<base::CommandLine> command) {
  if (!command) {
    base::DeleteFile(dir.AppendASCII(file));
    return;
  }
  std::string arguments;
  for (const std::string& arg : command->argv()) {
    base::StrAppend(&arguments,
                    {"<string>", base::EscapeForHTML(arg), "</string>"});
  }
  // AbandonProcessGroup: an update restarts Sumo from a helper that outlives it.
  const std::string entry = base::StrCat(
      {R"(<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>)",
       base::FilePath(file).RemoveFinalExtension().value(), R"(</string>
<key>AssociatedBundleIdentifiers</key><string>)",
       base::apple::BaseBundleID(), R"(</string>
<key>ProgramArguments</key><array>)",
       arguments, R"(</array>
<key>RunAtLoad</key><true/>
<key>AbandonProcessGroup</key><true/>
</dict></plist>
)"});
  if (!base::CreateDirectory(dir) ||
      !base::WriteFile(dir.AppendASCII(file), entry)) {
    LOG(WARNING) << "sumo-link: could not write the login entry";
  }
}

base::FilePath DefaultAutostartDir() {
  return base::GetHomeDir().AppendASCII("Library").AppendASCII("LaunchAgents");
}

// No zombie when it ends: base reaps a lost child on Linux only
// (EnsureProcessGetsReaped). A pool thread waits for it, for as long as it runs.
void ReapWhenItExits(base::Process process) {
  base::ThreadPool::PostTask(
      FROM_HERE,
      {base::MayBlock(), base::WithBaseSyncPrimitives(),
       base::TaskShutdownBehavior::CONTINUE_ON_SHUTDOWN},
      base::BindOnce([](base::Process p) { p.WaitForExit(nullptr); },
                     std::move(process)));
}
#endif  // BUILDFLAG(IS_MAC)

// Blocking: start sumo-link and wait for its own control.json. Until it writes
// one, the file is an earlier helper's, which may still be ending: skipped.
std::optional<ControlInfo> LaunchAndWait() {
  const std::optional<Paths> paths = GetPaths();
  if (!paths) {
    return std::nullopt;
  }
  if (!base::PathExists(paths->exe) || !base::PathExists(paths->tor)) {
    LOG(WARNING) << "sumo-link: missing from this install ("
                 << paths->exe.AsUTF8Unsafe() << ")";
    return std::nullopt;
  }
  if (!base::CreateDirectory(paths->data)) {
    return std::nullopt;
  }
  base::LaunchOptions options;
#if BUILDFLAG(IS_WIN)
  options.start_hidden = true;
#endif
  base::Process process = base::LaunchProcess(RunCommand(*paths), options);
  if (!process.IsValid()) {
    LOG(WARNING) << "sumo-link: could not start";
    return std::nullopt;
  }
#if BUILDFLAG(IS_LINUX)
  base::EnsureProcessGetsReaped(process.Duplicate());  // no zombie when it ends
#elif BUILDFLAG(IS_MAC)
  ReapWhenItExits(process.Duplicate());
#endif
  const base::TimeTicks deadline = base::TimeTicks::Now() + kControlWait;
  while (base::TimeTicks::Now() < deadline) {
    std::optional<ControlInfo> info = ReadControl(paths->data);
    if (info && static_cast<base::ProcessId>(info->pid) == process.Pid()) {
      return info;
    }
    base::PlatformThread::Sleep(base::Milliseconds(200));
  }
  LOG(WARNING) << "sumo-link: no control.json after start";
  return std::nullopt;
}

// Blocking: the running helper's control info (for the shutdown).
std::optional<ControlInfo> StopInfo() {
  const std::optional<Paths> paths = GetPaths();
  if (!paths) {
    return std::nullopt;
  }
  std::optional<ControlInfo> info = ReadControl(paths->data);
  if (info && !ProcessAlive(info->pid)) {
    return std::nullopt;
  }
  return info;
}

}  // namespace

std::optional<ControlInfo> ParseControlInfo(const std::string& json) {
  std::optional<base::Value> v = base::JSONReader::Read(json, base::JSON_PARSE_RFC);
  if (!v || !v->is_dict()) {
    return std::nullopt;
  }
  const base::DictValue& d = v->GetDict();
  ControlInfo info;
  info.port = d.FindInt("port").value_or(0);
  info.sync_port = d.FindInt("sync_port").value_or(0);
  info.pid = d.FindInt("pid").value_or(0);
  if (const std::string* token = d.FindString("token")) {
    info.token = *token;
  }
  if (info.port <= 0 || info.port > 65535 || info.token.empty() ||
      info.pid <= 0 || info.sync_port < 0 || info.sync_port > 65535) {
    return std::nullopt;
  }
  return info;
}

// static
SumoLinkManager* SumoLinkManager::GetInstance() {
  static base::NoDestructor<SumoLinkManager> instance;
  return instance.get();
}

SumoLinkManager::SumoLinkManager()
    : helper_runner_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskPriority::USER_VISIBLE})),
      login_runner_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskPriority::BEST_EFFORT})) {}
SumoLinkManager::~SumoLinkManager() = default;

void SumoLinkManager::Start() {
  if (started_) {
    return;
  }
  started_ = true;
  const std::string test_key =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
          kTestRunKeySwitch);
#if BUILDFLAG(IS_WIN)
  run_key_ = kRunKey;
  if (base::StartsWith(test_key, "Software\\")) {
    run_key_ = base::UTF8ToWide(test_key);
  }
  login_name_ = LoginValue();
#elif BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_MAC)
  // The test key is a folder that stands in for ~/.config/autostart (Linux) or
  // ~/Library/LaunchAgents (Mac).
  run_key_ = test_key.starts_with("/") ? base::FilePath(test_key)
                                       : DefaultAutostartDir();
  login_name_ = LoginFile();
#endif
  PrefService* local_state = g_browser_process->local_state();
  registrar_.Init(local_state);
  registrar_.Add(kEnabledPref,
                 base::BindRepeating(&SumoLinkManager::Apply,
                                     weak_factory_.GetWeakPtr()));
  login_registrar_.Init(local_state);
  for (const char* pref : {kEnabledPref, kTrayOnClosePref, kStartAtLoginPref,
                           kStartBlockedPref}) {
    login_registrar_.Add(pref,
                         base::BindRepeating(&SumoLinkManager::ApplyLoginEntry,
                                             weak_factory_.GetWeakPtr()));
  }
  ApplyLoginEntry();
  // Off at start: clear what a helper that is gone left behind.
  if (!local_state->GetBoolean(kEnabledPref)) {
    Publish(nullptr);
    return;
  }
  Apply();
}

void SumoLinkManager::Apply() {
  const uint64_t generation = ++generation_;
  const bool on = g_browser_process->local_state()->GetBoolean(kEnabledPref);
  if (on) {
    helper_runner_->PostTaskAndReplyWithResult(
        FROM_HERE, base::BindOnce(&LaunchAndWait),
        base::BindOnce(&SumoLinkManager::OnStarted,
                       weak_factory_.GetWeakPtr(), generation));
  } else {
    helper_runner_->PostTaskAndReplyWithResult(
        FROM_HERE, base::BindOnce(&StopInfo),
        base::BindOnce(&SumoLinkManager::OnStopInfo,
                       weak_factory_.GetWeakPtr(), generation));
  }
}

void SumoLinkManager::ApplyLoginEntry() {
  const PrefService* local_state = g_browser_process->local_state();
  // Without the tray a start with no window would have nowhere to go; a Mac app
  // needs none.
  const bool on = local_state->GetBoolean(kEnabledPref) &&
                  (BUILDFLAG(IS_MAC) ||
                   local_state->GetBoolean(kTrayOnClosePref)) &&
                  local_state->GetBoolean(kStartAtLoginPref);
#if BUILDFLAG(IS_WIN)
  if (sumo_store::IsPackaged()) {
    // The package has one startup task, and it opens the usual data folder: a
    // Sumo started with another one leaves it alone (but for a test's).
    const base::CommandLine& current = *base::CommandLine::ForCurrentProcess();
    if (!current.HasSwitch(switches::kUserDataDir) ||
        current.HasSwitch(kTestRunKeySwitch)) {
      login_runner_->PostTaskAndReplyWithResult(
          FROM_HERE, base::BindOnce(&sumo_store::SetStartupTask, on),
          base::BindOnce(&SumoLinkManager::OnStartupTask,
                         weak_factory_.GetWeakPtr()));
    }
    return;
  }
#endif
  login_runner_->PostTask(
      FROM_HERE,
      base::BindOnce(&SetLoginEntry, run_key_, login_name_,
                     on ? std::make_optional(LoginCommand()) : std::nullopt));
}

#if BUILDFLAG(IS_WIN)
void SumoLinkManager::OnStartupTask(sumo_store::StartupTask task) {
  g_browser_process->local_state()->SetBoolean(
      kStartBlockedPref, task == sumo_store::StartupTask::kBlocked);
}
#endif

void SumoLinkManager::OnStarted(uint64_t generation,
                                std::optional<ControlInfo> info) {
  if (generation != generation_) {
    return;  // switched again meanwhile: that Apply decides
  }
  Publish(info ? &*info : nullptr);
}

void SumoLinkManager::OnStopInfo(uint64_t generation,
                                 std::optional<ControlInfo> info) {
  if (generation != generation_) {
    return;
  }
  Publish(nullptr);
  if (!info) {
    return;
  }
  auto request = std::make_unique<network::ResourceRequest>();
  request->url = GURL("http://127.0.0.1:" + base::NumberToString(info->port) +
                      "/control/shutdown");
  request->method = net::HttpRequestHeaders::kPostMethod;
  request->credentials_mode = network::mojom::CredentialsMode::kOmit;
  request->load_flags = net::LOAD_DISABLE_CACHE;
  request->headers.SetHeader(net::HttpRequestHeaders::kAuthorization,
                             "Bearer " + info->token);
  shutdown_loader_ = network::SimpleURLLoader::Create(
      std::move(request), ControlTrafficAnnotation());
  shutdown_loader_->SetTimeoutDuration(base::Seconds(10));
  shutdown_loader_->AttachStringForUpload(std::string(), "application/json");
  shutdown_loader_->DownloadToString(
      g_browser_process->system_network_context_manager()
          ->GetURLLoaderFactory(),
      base::BindOnce(&SumoLinkManager::OnShutdownSent,
                     weak_factory_.GetWeakPtr()),
      4096);
}

void SumoLinkManager::OnShutdownSent(std::optional<std::string> response) {
  if (!response) {
    LOG(WARNING) << "sumo-link: the shutdown request failed";
  }
  shutdown_loader_.reset();
}

void SumoLinkManager::Publish(const ControlInfo* info) {
  PrefService* local_state = g_browser_process->local_state();
  local_state->SetInteger(kControlPortPref, info ? info->port : 0);
  local_state->SetString(kControlTokenPref, info ? info->token : std::string());
  local_state->SetInteger(kSyncPortPref, info ? info->sync_port : 0);
}

}  // namespace sumo_link
