// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_tor/sumo_tor_launcher.h"

#include <cstdlib>
#include <utility>

#include "base/base_paths.h"
#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/path_service.h"
#include "base/process/process_handle.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/browser_process.h"
#include "chrome/common/chrome_paths.h"

#include "base/process/launch.h"

#if BUILDFLAG(IS_WIN)
#include <winsock2.h>
#include <windows.h>

#include "base/win/scoped_process_information.h"
#include "base/win/startup_information.h"
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#include "base/files/scoped_file.h"
#include "base/posix/eintr_wrapper.h"
#endif

namespace sumo_tor {

namespace {

constexpr char kSocksReady[] = "Opened Socks listener connection (ready) on ";
constexpr char kControlReady[] =
    "Opened Control listener connection (ready) on ";
constexpr char kBootstrapped[] = "Bootstrapped ";
#if BUILDFLAG(IS_WIN)
constexpr char kTorExe[] = "tor.exe";
#else
constexpr char kTorExe[] = "tor";
#endif

// Port at the end of "...on 127.0.0.1:9150"; 0 if none.
int TrailingPort(const std::string& line) {
  const size_t colon = line.rfind(':');
  int port = 0;
  if (colon == std::string::npos ||
      !base::StringToInt(base::TrimWhitespaceASCII(line.substr(colon + 1),
                                                   base::TRIM_ALL),
                         &port)) {
    return 0;
  }
  return port;
}

#if BUILDFLAG(IS_WIN)
using NativeSocket = SOCKET;
constexpr NativeSocket kNoSocket = INVALID_SOCKET;
#else
using NativeSocket = int;
constexpr NativeSocket kNoSocket = -1;
#endif

// A blocking connection to tor's control port (control-spec.txt), used on the
// control thread for one request at a time.
class ControlConnection {
 public:
  ControlConnection() = default;
  ControlConnection(const ControlConnection&) = delete;
  ControlConnection& operator=(const ControlConnection&) = delete;
  ~ControlConnection() {
#if BUILDFLAG(IS_WIN)
    if (socket_ != kNoSocket) {
      ::closesocket(socket_);
    }
    if (started_) {
      ::WSACleanup();
    }
#else
    if (socket_ != kNoSocket) {
      IGNORE_EINTR(::close(socket_));
    }
#endif
  }

  bool Connect(int port) {
#if BUILDFLAG(IS_WIN)
    WSADATA data;
    started_ = ::WSAStartup(MAKEWORD(2, 2), &data) == 0;
    if (!started_) {
      return false;
    }
    const DWORD timeout = 15000;  // ms
#else
    const timeval timeout = {15, 0};
#endif
    socket_ = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (socket_ == kNoSocket) {
      return false;
    }
#if BUILDFLAG(IS_MAC)
    // macOS has no MSG_NOSIGNAL: a write to a closed socket must not SIGPIPE.
    const int on = 1;
    ::setsockopt(socket_, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof(on));
#endif
    ::setsockopt(socket_, SOL_SOCKET, SO_RCVTIMEO,
                 reinterpret_cast<const char*>(&timeout), sizeof(timeout));
    ::setsockopt(socket_, SOL_SOCKET, SO_SNDTIMEO,
                 reinterpret_cast<const char*>(&timeout), sizeof(timeout));
    sockaddr_in address = {};
    address.sin_family = AF_INET;
    address.sin_port = htons(static_cast<uint16_t>(port));
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    return ::connect(socket_, reinterpret_cast<sockaddr*>(&address),
                     sizeof(address)) == 0;
  }

  // Sends `command` and reads the reply: every line, data lines included.
  // True when the final status is 250.
  bool Request(const std::string& command, std::vector<std::string>* lines) {
    const std::string out = command + "\r\n";
#if BUILDFLAG(IS_WIN)
    const bool sent = ::send(socket_, out.data(), static_cast<int>(out.size()),
                             0) == static_cast<int>(out.size());
#else
#if BUILDFLAG(IS_MAC)
    constexpr int kSendFlags = 0;  // SO_NOSIGPIPE, set in Connect()
#else
    constexpr int kSendFlags = MSG_NOSIGNAL;
#endif
    const bool sent =
        HANDLE_EINTR(::send(socket_, out.data(), out.size(), kSendFlags)) ==
        static_cast<ssize_t>(out.size());
#endif
    if (!sent) {
      return false;
    }
    bool in_data = false;
    std::string line;
    while (ReadLine(&line)) {
      if (lines) {
        lines->push_back(line);
      }
      if (in_data) {
        in_data = line != ".";
        continue;
      }
      if (line.size() < 4) {
        return false;
      }
      if (line[3] == '+') {
        in_data = true;  // "250+key=" then data lines up to "."
      } else if (line[3] == ' ') {
        return line.starts_with("250");
      }
    }
    return false;
  }

 private:
  bool ReadLine(std::string* line) {
    size_t end;
    while ((end = buffer_.find("\r\n")) == std::string::npos) {
      char chunk[4096];
#if BUILDFLAG(IS_WIN)
      const int read = ::recv(socket_, chunk, sizeof(chunk), 0);
#else
      const ssize_t read = HANDLE_EINTR(::recv(socket_, chunk, sizeof(chunk), 0));
#endif
      if (read <= 0) {
        return false;
      }
      buffer_.append(chunk, static_cast<size_t>(read));
    }
    *line = buffer_.substr(0, end);
    buffer_.erase(0, end + 2);
    return true;
  }

  NativeSocket socket_ = kNoSocket;
#if BUILDFLAG(IS_WIN)
  bool started_ = false;
#endif
  std::string buffer_;
};

// Control thread: authenticates with the cookie and closes every circuit whose
// SOCKS username is `site`. False if tor could not be reached or refused.
bool CloseSiteCircuits(int port,
                       const base::FilePath& cookie_file,
                       const std::string& site) {
  std::string cookie;
  if (!base::ReadFileToString(cookie_file, &cookie) || cookie.empty()) {
    LOG(WARNING) << "sumo_tor: no control cookie";
    return false;
  }
  ControlConnection control;
  if (!control.Connect(port) ||
      !control.Request("AUTHENTICATE " + base::HexEncode(cookie), nullptr)) {
    LOG(WARNING) << "sumo_tor: control port refused";
    return false;
  }
  std::vector<std::string> status;
  if (!control.Request("GETINFO circuit-status", &status)) {
    return false;
  }
  // "<id> BUILT $A~a,$B~b,$C~c BUILD_FLAGS=... SOCKS_USERNAME="site" ..."
  const std::string needle = "SOCKS_USERNAME=\"" + site + "\"";
  int closed = 0;
  for (const std::string& line : status) {
    if (line.find(needle) == std::string::npos) {
      continue;
    }
    const std::string id = line.substr(0, line.find(' '));
    if (control.Request("CLOSECIRCUIT " + id, nullptr)) {
      ++closed;
    }
  }
  control.Request("QUIT", nullptr);
  LOG(INFO) << "sumo_tor: new circuit for a site: closed " << closed
            << " circuit(s)";
  return true;
}

}  // namespace

void SumoTorLauncher::NewCircuitForSite(const std::string& site,
                                        base::OnceCallback<void(bool)> done) {
  if (state_ != State::kReady || control_port_ == 0 || site.empty()) {
    std::move(done).Run(false);
    return;
  }
  if (!control_) {
    control_ = std::make_unique<base::Thread>("SumoTorControl");
    control_->Start();
  }
  control_->task_runner()->PostTaskAndReplyWithResult(
      FROM_HERE,
      base::BindOnce(&CloseSiteCircuits, control_port_, cookie_file_, site),
      std::move(done));
}

// static
SumoTorLauncher* SumoTorLauncher::Get() {
  static base::NoDestructor<SumoTorLauncher> instance;
  return instance.get();
}

SumoTorLauncher::SumoTorLauncher() = default;
SumoTorLauncher::~SumoTorLauncher() = default;

// static
const char* SumoTorLauncher::StateName(State state) {
  switch (state) {
    case State::kOff:
      return "off";
    case State::kStarting:
      return "starting";
    case State::kBootstrapping:
      return "bootstrapping";
    case State::kReady:
      return "ready";
    case State::kFailed:
      return "failed";
  }
  return "off";
}

void SumoTorLauncher::AddObserver(Observer* observer) {
  observers_.AddObserver(observer);
}

void SumoTorLauncher::RemoveObserver(Observer* observer) {
  observers_.RemoveObserver(observer);
}

void SumoTorLauncher::Start(base::OnceCallback<void(bool)> on_socks) {
  if (state_ == State::kBootstrapping || state_ == State::kReady) {
    std::move(on_socks).Run(true);
    return;
  }
  socks_callbacks_.push_back(std::move(on_socks));
  if (state_ == State::kStarting) {
    return;
  }
  error_.clear();
  progress_ = 0;
  SetState(State::kStarting);
  // tor opens its SOCKS port within a second or two; never wait forever.
  start_timeout_.Start(FROM_HERE, base::Seconds(30),
                       base::BindOnce(&SumoTorLauncher::Fail,
                                      base::Unretained(this),
                                      "Tor's SOCKS port is unavailable"));
  if (!reader_) {
    reader_ = std::make_unique<base::Thread>("SumoTorReader");
    reader_->Start();
  }
  ++generation_;
  // Reuse the port an open Tor window's proxy already points at.
  // Bridges as Settings has them now (Local State); a change applies the next
  // time tor starts.
  reader_->task_runner()->PostTask(
      FROM_HERE,
      base::BindOnce(&SumoTorLauncher::LaunchAndRead, socks_port_,
                     ReadBridgeConfig(g_browser_process->local_state()),
                     generation_,
                     base::SequencedTaskRunner::GetCurrentDefault(),
                     weak_factory_.GetWeakPtr()));
}

void SumoTorLauncher::Stop() {
  if (state_ == State::kOff) {
    return;
  }
  KillTor();
  // No Tor window is left whose proxy needs this port: the next tor picks one.
  socks_port_ = 0;
  control_port_ = 0;
  progress_ = 0;
  RunSocksCallbacks(false);
  SetState(State::kOff);
  LOG(INFO) << "sumo_tor: stopped";
}

void SumoTorLauncher::KillTor() {
  start_timeout_.Stop();
  ++generation_;  // its exit is expected, not a failure
  if (process_.IsValid()) {
    process_.Terminate(0, /*wait=*/false);
    process_.Close();
  }
#if BUILDFLAG(IS_WIN)
  job_.Close();
#endif
}

void SumoTorLauncher::Fail(const std::string& error) {
  if (state_ != State::kStarting && state_ != State::kBootstrapping) {
    return;
  }
  KillTor();
  error_ = error;
  LOG(WARNING) << "sumo_tor: failed: " << error_;
  RunSocksCallbacks(false);
  SetState(State::kFailed);
}

void SumoTorLauncher::SetState(State state) {
  state_ = state;
  for (Observer& observer : observers_) {
    observer.OnTorStateChanged();
  }
}

void SumoTorLauncher::RunSocksCallbacks(bool ok) {
  auto callbacks = std::move(socks_callbacks_);
  for (auto& callback : callbacks) {
    std::move(callback).Run(ok);
  }
}

void SumoTorLauncher::OnLaunched(int generation,
                                 base::Process process,
#if BUILDFLAG(IS_WIN)
                                 base::win::ScopedHandle job,
#endif
                                 base::FilePath cookie_file) {
  if (generation != generation_) {
    // Stopped while it started.
    process.Terminate(0, /*wait=*/false);
    return;
  }
  process_ = std::move(process);
#if BUILDFLAG(IS_WIN)
  job_ = std::move(job);
#endif
  cookie_file_ = std::move(cookie_file);
}

void SumoTorLauncher::OnLine(const std::string& line) {
  VLOG(1) << "sumo_tor: " << line;
  if (line.find("[err]") != std::string::npos ||
      line.find("[warn]") != std::string::npos) {
    LOG(WARNING) << "sumo_tor: " << line;
    const size_t tag = line.find("] ");
    if (line.find("[err]") != std::string::npos && tag != std::string::npos) {
      error_ = line.substr(tag + 2);
    }
  }
  if (line.find(kControlReady) != std::string::npos) {
    control_port_ = TrailingPort(line);
    LOG(INFO) << "sumo_tor: control on 127.0.0.1:" << control_port_;
  }
  if (line.find(kSocksReady) != std::string::npos) {
    const int port = TrailingPort(line);
    if (port > 0 && state_ == State::kStarting) {
      start_timeout_.Stop();
      socks_port_ = port;
      LOG(INFO) << "sumo_tor: SOCKS on 127.0.0.1:" << port;
      SetState(State::kBootstrapping);
      RunSocksCallbacks(true);
    }
  }
  const size_t boot = line.find(kBootstrapped);
  if (boot != std::string::npos &&
      (state_ == State::kBootstrapping || state_ == State::kReady)) {
    progress_ = std::atoi(line.c_str() + boot + sizeof(kBootstrapped) - 1);
    // "Bootstrapped 50% (loading_descriptors): Loading relay descriptors"
    const size_t summary = line.find("): ", boot);
    progress_summary_ =
        summary == std::string::npos ? std::string() : line.substr(summary + 3);
    if (progress_ >= 100) {
      LOG(INFO) << "sumo_tor: bootstrapped";
      SetState(State::kReady);
    } else {
      SetState(State::kBootstrapping);
    }
  }
}

void SumoTorLauncher::OnExited(int generation) {
  if (generation != generation_ || state_ == State::kOff) {
    return;
  }
  Fail(error_.empty() ? std::string("Tor stopped unexpectedly") : error_);
}

// static
void SumoTorLauncher::LaunchAndRead(
    int requested_port,
    BridgeConfig bridges,
    int generation,
    scoped_refptr<base::SequencedTaskRunner> ui,
    base::WeakPtr<SumoTorLauncher> launcher) {
  auto fail = [&](const std::string& error) {
    ui->PostTask(FROM_HERE,
                 base::BindOnce(&SumoTorLauncher::OnLine, launcher,
                                "[err] " + error));
    ui->PostTask(FROM_HERE, base::BindOnce(&SumoTorLauncher::OnExited,
                                           launcher, generation));
  };
  // tor's output, split into lines for the UI thread.
  std::string pending;
  auto post_lines = [&](std::string_view chunk) {
    pending.append(chunk);
    size_t newline;
    while ((newline = pending.find('\n')) != std::string::npos) {
      std::string line(base::TrimWhitespaceASCII(
          std::string_view(pending).substr(0, newline), base::TRIM_TRAILING));
      pending.erase(0, newline + 1);
      ui->PostTask(FROM_HERE, base::BindOnce(&SumoTorLauncher::OnLine,
                                             launcher, std::move(line)));
    }
  };

  base::FilePath assets;
  base::FilePath user_data;
  if (!base::PathService::Get(base::DIR_ASSETS, &assets) ||
      !base::PathService::Get(chrome::DIR_USER_DATA, &user_data)) {
    fail("Sumo's data folders could not be located");
    return;
  }
  const base::FilePath tor_dir = assets.AppendASCII("SumoTor");
  const base::FilePath tor_exe = tor_dir.AppendASCII(kTorExe);
  if (!base::PathExists(tor_exe)) {
    fail(std::string("Tor is missing from this Sumo install (SumoTor/") +
         kTorExe + ")");
    return;
  }
  // Tor's own state (consensus cache, guards) lives with the user data, like
  // Tor Browser; the browsing in Tor windows is never written to disk.
  const base::FilePath home = user_data.AppendASCII("Sumo Tor");
  const base::FilePath data = home.AppendASCII("data");
  const base::FilePath torrc = home.AppendASCII("torrc");
  if (!base::CreateDirectory(data) ||
      (!base::PathExists(torrc) && !base::WriteFile(torrc, ""))) {
    fail("Sumo could not create " + home.AsUTF8Unsafe());
    return;
  }

  // An empty torrc of our own: a user's %APPDATA%\tor\torrc never applies.
  base::CommandLine cmd(tor_exe);
  for (const char* arg : {"--ignore-missing-torrc", "-f"}) {
    cmd.AppendArg(arg);
  }
  cmd.AppendArgPath(torrc);
  cmd.AppendArg("--defaults-torrc");
  cmd.AppendArgPath(torrc);
  cmd.AppendArg("--DataDirectory");
  cmd.AppendArgPath(data);
  cmd.AppendArg("--SocksPort");
  cmd.AppendArg(requested_port > 0
                    ? "127.0.0.1:" + base::NumberToString(requested_port)
                    : std::string("127.0.0.1:auto"));
  cmd.AppendArg("--GeoIPFile");
  cmd.AppendArgPath(tor_dir.AppendASCII("geoip"));
  cmd.AppendArg("--GeoIPv6File");
  cmd.AppendArgPath(tor_dir.AppendASCII("geoip6"));
  cmd.AppendArg("--ClientOnly");
  cmd.AppendArg("1");
  // Bridges (Settings: "Use bridges"): built-in obfs4 or snowflake, or the
  // user's own lines, through lyrebird beside tor.
  std::string bridge_error;
  const std::vector<std::string> bridge_args =
      BridgeArgs(tor_dir, bridges, &bridge_error);
  if (!bridge_error.empty()) {
    fail(bridge_error);
    return;
  }
  for (const std::string& arg : bridge_args) {
    cmd.AppendArg(arg);
  }
  // Control port for "New Tor connection for this site": loopback, and only a
  // reader of the cookie file (this user's profile) can use it.
  const base::FilePath cookie = home.AppendASCII("control_auth_cookie");
  cmd.AppendArg("--ControlPort");
  cmd.AppendArg("127.0.0.1:auto");
  cmd.AppendArg("--CookieAuthentication");
  cmd.AppendArg("1");
  cmd.AppendArg("--CookieAuthFile");
  cmd.AppendArgPath(cookie);
  cmd.AppendArg("--Log");
  cmd.AppendArg("notice stdout");
  // Tor exits on its own if the browser goes away.
  cmd.AppendArg("--__OwningControllerProcess");
  cmd.AppendArg(base::NumberToString(base::GetCurrentProcId()));

#if BUILDFLAG(IS_WIN)
  SECURITY_ATTRIBUTES inheritable = {sizeof(inheritable), nullptr, TRUE};
  HANDLE read_end = nullptr;
  HANDLE write_end = nullptr;
  if (!::CreatePipe(&read_end, &write_end, &inheritable, 0)) {
    fail("Sumo could not start Tor (pipe)");
    return;
  }
  base::win::ScopedHandle read_pipe(read_end);
  base::win::ScopedHandle write_pipe(write_end);
  ::SetHandleInformation(read_end, HANDLE_FLAG_INHERIT, 0);

  // Only the pipe is inherited; tor gets no console window.
  base::win::StartupInformation startup;
  HANDLE inherit[] = {write_end};
  if (!startup.InitializeProcThreadAttributeList(1) ||
      !startup.UpdateProcThreadAttribute(PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                         inherit, sizeof(inherit))) {
    fail("Sumo could not start Tor (startup)");
    return;
  }
  STARTUPINFOW* si = startup.startup_info();
  si->dwFlags |= STARTF_USESHOWWINDOW | STARTF_USESTDHANDLES;
  si->wShowWindow = SW_HIDE;
  si->hStdInput = nullptr;
  si->hStdOutput = write_end;
  si->hStdError = write_end;

  base::win::ScopedHandle job(::CreateJobObjectW(nullptr, nullptr));
  if (!job.is_valid() ||
      !base::SetJobObjectLimitFlags(job.get(),
                                    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)) {
    fail("Sumo could not start Tor (job)");
    return;
  }

  std::wstring command_line = cmd.GetCommandLineString();
  PROCESS_INFORMATION raw = {};
  if (!::CreateProcessW(nullptr, command_line.data(), nullptr, nullptr,
                        /*bInheritHandles=*/TRUE,
                        CREATE_NO_WINDOW | CREATE_SUSPENDED |
                            EXTENDED_STARTUPINFO_PRESENT,
                        nullptr, tor_dir.value().c_str(), si, &raw)) {
    fail("Windows could not start tor.exe (error " +
         base::NumberToString(::GetLastError()) + ")");
    return;
  }
  base::win::ScopedProcessInformation info(raw);
  ::AssignProcessToJobObject(job.get(), info.process_handle());
  ::ResumeThread(info.thread_handle());
  write_pipe.Close();  // ours; tor holds its copy

  base::Process process(info.TakeProcessHandle());
  ui->PostTask(FROM_HERE,
               base::BindOnce(&SumoTorLauncher::OnLaunched, launcher,
                              generation, process.Duplicate(), std::move(job),
                              cookie));
  LOG(INFO) << "sumo_tor: launched tor (pid " << process.Pid() << ")";

  char buffer[4096];
  DWORD read = 0;
  while (::ReadFile(read_pipe.get(), buffer, sizeof(buffer), &read, nullptr) &&
         read > 0) {
    post_lines(std::string_view(buffer, read));
  }
#else
  int fds[2];
  if (::pipe(fds) != 0) {
    fail("Sumo could not start Tor (pipe)");
    return;
  }
  base::ScopedFD read_pipe(fds[0]);
  base::ScopedFD write_pipe(fds[1]);
  base::LaunchOptions options;
  options.fds_to_remap.emplace_back(write_pipe.get(), STDOUT_FILENO);
  options.fds_to_remap.emplace_back(write_pipe.get(), STDERR_FILENO);
  options.current_directory = tor_dir;
#if BUILDFLAG(IS_LINUX)
  // The Tor Expert Bundle's tor finds libevent and OpenSSL beside it (it has no
  // RUNPATH; Tor Browser starts it the same way). The macOS tor loads libevent
  // from @executable_path; on Mac SumoTor is in the framework's Resources
  // (base::DIR_ASSETS), bundled by sumo_tor:tor_bundle_data.
  options.environment["LD_LIBRARY_PATH"] = tor_dir.value();
#endif
  base::Process process = base::LaunchProcess(cmd, options);
  write_pipe.reset();  // ours; tor holds its copy
  if (!process.IsValid()) {
    fail("Sumo could not start tor");
    return;
  }
  ui->PostTask(FROM_HERE,
               base::BindOnce(&SumoTorLauncher::OnLaunched, launcher,
                              generation, process.Duplicate(), cookie));
  LOG(INFO) << "sumo_tor: launched tor (pid " << process.Pid() << ")";

  char buffer[4096];
  ssize_t read = 0;
  while ((read = HANDLE_EINTR(::read(read_pipe.get(), buffer, sizeof(buffer)))) >
         0) {
    post_lines(std::string_view(buffer, static_cast<size_t>(read)));
  }
#endif
  int exit_code = 0;
  process.WaitForExitWithTimeout(base::Seconds(10), &exit_code);
  LOG(INFO) << "sumo_tor: tor exited (" << exit_code << ")";
  ui->PostTask(FROM_HERE, base::BindOnce(&SumoTorLauncher::OnExited, launcher,
                                         generation));
}

}  // namespace sumo_tor
