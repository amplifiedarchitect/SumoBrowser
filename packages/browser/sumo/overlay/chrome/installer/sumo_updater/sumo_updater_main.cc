// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// A small update of Sumo. The browser's updater (sumo_update/browser_updater.cc) downloads
// it, checks its signature and runs it hidden with --silent, exactly like the full installer.
//
//   1. It rebuilds the new release's setup.exe and chrome.7z from the installed Sumo and the
//      changes it carries, checks that they are byte for byte the full installer's, and runs
//      setup.exe on them.
//   2. If that isn't possible (another version installed, a changed file, a crash), it downloads
//      the full installer it names, checks its SHA-256 and runs that.
//
// Steps 1 and 2 run as children of this program, so a crash in one is only a failed step.
// Log: %TEMP%\sumo_updater.log.

#include <windows.h>

#include <winhttp.h>

#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/at_exit.h"
#include "base/base_paths.h"
#include "base/command_line.h"
#include "base/files/file.h"
#include "base/files/file_util.h"
#include "base/files/memory_mapped_file.h"
#include "base/files/scoped_temp_dir.h"
#include "base/logging.h"
#include "base/logging/logging_settings.h"
#include "base/path_service.h"
#include "base/process/launch.h"
#include "base/process/process.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/installer/sumo_updater/update_package.h"

namespace {

// This program's own steps. Everything else on the command line is for setup.
constexpr char kStepRebuild[] = "sumo-step-rebuild";
constexpr char kStepFetch[] = "sumo-step-fetch";

constexpr wchar_t kFullName[] = L"full-setup.exe";

struct HInternetCloser {
  void operator()(void* handle) const { ::WinHttpCloseHandle(handle); }
};
using ScopedHInternet = std::unique_ptr<void, HInternetCloser>;

// Downloads `url` into `path`. The caller checks what came.
bool Download(const std::string& url, const base::FilePath& path) {
  const std::wstring wide_url = base::UTF8ToWide(url);
  URL_COMPONENTS parts = {.dwStructSize = sizeof(parts)};
  parts.dwHostNameLength = static_cast<DWORD>(-1);
  parts.dwUrlPathLength = static_cast<DWORD>(-1);
  parts.dwExtraInfoLength = static_cast<DWORD>(-1);
  if (!::WinHttpCrackUrl(wide_url.c_str(), 0, 0, &parts)) {
    return false;
  }
  const std::wstring host(parts.lpszHostName, parts.dwHostNameLength);
  std::wstring target(parts.lpszUrlPath, parts.dwUrlPathLength);
  target.append(parts.lpszExtraInfo, parts.dwExtraInfoLength);

  ScopedHInternet session(::WinHttpOpen(
      L"Sumo-Update", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
      WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
  ScopedHInternet connection(
      session ? ::WinHttpConnect(session.get(), host.c_str(), parts.nPort, 0)
              : nullptr);
  ScopedHInternet request(
      connection
          ? ::WinHttpOpenRequest(
                connection.get(), L"GET", target.c_str(), nullptr,
                WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                parts.nScheme == INTERNET_SCHEME_HTTPS ? WINHTTP_FLAG_SECURE
                                                       : 0)
          : nullptr);
  DWORD status = 0;
  DWORD status_size = sizeof(status);
  if (!request ||
      !::WinHttpSendRequest(request.get(), WINHTTP_NO_ADDITIONAL_HEADERS, 0,
                            WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
      !::WinHttpReceiveResponse(request.get(), nullptr) ||
      !::WinHttpQueryHeaders(
          request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
          WINHTTP_HEADER_NAME_BY_INDEX, &status, &status_size,
          WINHTTP_NO_HEADER_INDEX) ||
      status != HTTP_STATUS_OK) {
    LOG(ERROR) << "download failed: status " << status << ", error "
               << ::GetLastError();
    return false;
  }

  base::File file(path,
                  base::File::FLAG_CREATE_ALWAYS | base::File::FLAG_WRITE);
  std::vector<uint8_t> buffer(1 << 18);
  while (file.IsValid()) {
    DWORD read = 0;
    if (!::WinHttpReadData(request.get(), buffer.data(),
                           static_cast<DWORD>(buffer.size()), &read)) {
      LOG(ERROR) << "download stopped: error " << ::GetLastError();
      return false;
    }
    if (!read) {
      return true;
    }
    if (!file.WriteAtCurrentPosAndCheck(base::span(buffer).first(read))) {
      break;
    }
  }
  LOG(ERROR) << "can't write " << path.value();
  return false;
}

bool StepRebuild(const base::FilePath& dir) {
  const std::optional<sumo_updater::InstalledSumo> installed =
      sumo_updater::FindInstalledSumo();
  if (!installed) {
    LOG(ERROR) << "no Sumo installed for this user";
    return false;
  }
  const base::FilePath parts = dir.Append(L"parts");
  const std::optional<base::DictValue> package =
      sumo_updater::OpenPackage(parts);
  return package && sumo_updater::Rebuild(*package, parts, *installed, dir);
}

bool StepFetch(const base::FilePath& dir) {
  const std::optional<base::DictValue> package =
      sumo_updater::OpenPackage(dir.Append(L"parts"));
  const base::DictValue* full = package ? package->FindDict("full") : nullptr;
  const std::string* url = full ? full->FindString("url") : nullptr;
  const std::string* sha256 = full ? full->FindString("sha256") : nullptr;
  if (!url || !sha256) {
    return false;
  }
  const base::FilePath path = dir.Append(kFullName);
  base::MemoryMappedFile file;
  if (!Download(*url, path) || !file.Initialize(path)) {
    return false;
  }
  if (sumo_updater::Sha256(file.bytes()) != *sha256) {
    LOG(ERROR) << "the download is not the release's installer";
    return false;
  }
  return true;
}

// Runs a program to its end; its exit code, or -1 when it didn't start.
int Run(const base::CommandLine& command_line) {
  base::LaunchOptions options;
  options.start_hidden = true;
  base::Process process = base::LaunchProcess(command_line, options);
  int exit_code = -1;
  if (!process.IsValid() || !process.WaitForExit(&exit_code)) {
    LOG(ERROR) << "can't run " << command_line.GetProgram().value();
    return -1;
  }
  return exit_code;
}

bool RunStep(const char* step, const base::FilePath& dir) {
  base::FilePath exe;
  if (!base::PathService::Get(base::FILE_EXE, &exe)) {
    return false;
  }
  base::CommandLine command_line(exe);
  command_line.AppendSwitchPath(step, dir);
  const int exit_code = Run(command_line);
  LOG(WARNING) << step << ": exit code " << exit_code;
  return exit_code == 0;
}

int Update(const base::CommandLine& arguments) {
  {
    base::ScopedTempDir dir;
    if (dir.CreateUniqueTempDir() && RunStep(kStepRebuild, dir.GetPath())) {
      base::CommandLine setup(dir.GetPath().Append(sumo_updater::kSetupName));
      setup.AppendSwitchPath("uncompressed-archive",
                             dir.GetPath().Append(sumo_updater::kArchiveName));
      setup.AppendArguments(arguments, /*include_program=*/false);
      const int exit_code = Run(setup);
      LOG(WARNING) << "small update: setup's exit code " << exit_code;
      if (exit_code == 0) {
        return 0;
      }
    }
  }  // Gives back the disk space the full installer needs.

  base::ScopedTempDir dir;
  if (!dir.CreateUniqueTempDir() || !RunStep(kStepFetch, dir.GetPath())) {
    return 1;
  }
  base::CommandLine full(dir.GetPath().Append(kFullName));
  full.AppendArguments(arguments, /*include_program=*/false);
  const int exit_code = Run(full);
  LOG(WARNING) << "full installer: exit code " << exit_code;
  return exit_code;
}

}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, wchar_t*, int) {
  // Nobody sees this program: a crash is an exit code, never a Windows dialog.
  ::SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
  base::AtExitManager at_exit;
  base::CommandLine::Init(0, nullptr);
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  const bool rebuild = command_line.HasSwitch(kStepRebuild);
  const bool fetch = command_line.HasSwitch(kStepFetch);

  base::FilePath log;
  if (base::GetTempDir(&log)) {
    log = log.Append(L"sumo_updater.log");
    logging::LoggingSettings settings;
    settings.logging_dest = logging::LOG_TO_FILE;
    settings.log_file_path = log.value().c_str();
    settings.delete_old = rebuild || fetch
                              ? logging::APPEND_TO_OLD_LOG_FILE
                              : logging::DELETE_OLD_LOG_FILE;
    logging::InitLogging(settings);
    logging::SetLogItems(/*enable_process_id=*/true, /*enable_thread_id=*/false,
                         /*enable_timestamp=*/true, /*enable_tickcount=*/false);
  }

  if (rebuild) {
    return StepRebuild(command_line.GetSwitchValuePath(kStepRebuild)) ? 0 : 1;
  }
  if (fetch) {
    return StepFetch(command_line.GetSwitchValuePath(kStepFetch)) ? 0 : 1;
  }
  return Update(command_line);
}
