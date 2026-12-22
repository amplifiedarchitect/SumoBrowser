// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_store/sumo_store.h"

#include <windows.h>

#include <appmodel.h>
#include <windows.foundation.h>
#include <wrl/client.h>

#include "base/logging.h"
#include "base/threading/platform_thread.h"
#include "base/time/time.h"
#include "base/win/core_winrt_util.h"
#include "base/win/scoped_hstring.h"
#include "base/win/scoped_winrt_initializer.h"

namespace sumo_store {

namespace {

using ABI::Windows::ApplicationModel::IStartupTask;
using ABI::Windows::ApplicationModel::IStartupTaskStatics;
using ABI::Windows::ApplicationModel::StartupTaskState;
using ABI::Windows::Foundation::IAsyncInfo;
using ABI::Windows::Foundation::IAsyncOperation;
using Microsoft::WRL::ComPtr;

constexpr wchar_t kTaskId[] = L"Sumo";
constexpr base::TimeDelta kAsyncWait = base::Seconds(10);

// Waits for a WinRT async operation by its status (the caller's thread may
// block; no message pump is needed for this).
template <typename T>
bool Await(IAsyncOperation<T>* op) {
  ComPtr<IAsyncInfo> info;
  if (FAILED(op->QueryInterface(IID_PPV_ARGS(&info)))) {
    return false;
  }
  const base::TimeTicks deadline = base::TimeTicks::Now() + kAsyncWait;
  while (base::TimeTicks::Now() < deadline) {
    AsyncStatus status = AsyncStatus::Started;
    if (FAILED(info->get_Status(&status))) {
      return false;
    }
    if (status != AsyncStatus::Started) {
      return status == AsyncStatus::Completed;
    }
    base::PlatformThread::Sleep(base::Milliseconds(20));
  }
  return false;
}

}  // namespace

bool IsPackaged() {
  UINT32 length = 0;
  return ::GetCurrentPackageFullName(&length, nullptr) !=
         APPMODEL_ERROR_NO_PACKAGE;
}

StartupTask AnswerToEnable(StartupTaskState state) {
  return state == StartupTaskState::StartupTaskState_Enabled ||
                 state == StartupTaskState::StartupTaskState_EnabledByPolicy
             ? StartupTask::kOn
             : StartupTask::kBlocked;
}

StartupTask SetStartupTask(bool on) {
  if (!IsPackaged()) {
    return StartupTask::kFailed;
  }
  base::win::ScopedWinrtInitializer winrt;
  if (!winrt.Succeeded()) {
    return StartupTask::kFailed;
  }
  ComPtr<IStartupTaskStatics> statics;
  if (FAILED((base::win::GetActivationFactory<
              IStartupTaskStatics,
              RuntimeClass_Windows_ApplicationModel_StartupTask>(&statics)))) {
    LOG(WARNING) << "sumo-store: Windows has no startup tasks";
    return StartupTask::kFailed;
  }
  base::win::ScopedHString id = base::win::ScopedHString::Create(kTaskId);
  ComPtr<IAsyncOperation<ABI::Windows::ApplicationModel::StartupTask*>> get;
  ComPtr<IStartupTask> task;
  if (FAILED(statics->GetAsync(id.get(), &get)) || !Await(get.Get()) ||
      FAILED(get->GetResults(&task)) || !task) {
    LOG(WARNING) << "sumo-store: the package has no startup task " << kTaskId;
    return StartupTask::kFailed;
  }
  if (!on) {
    return SUCCEEDED(task->Disable()) ? StartupTask::kOff
                                      : StartupTask::kFailed;
  }
  // A packaged desktop app is asked nothing here (Microsoft's reference for
  // RequestEnableAsync): the answer is the task's new state.
  ComPtr<IAsyncOperation<StartupTaskState>> request;
  StartupTaskState state = StartupTaskState::StartupTaskState_Disabled;
  if (FAILED(task->RequestEnableAsync(&request)) || !Await(request.Get()) ||
      FAILED(request->GetResults(&state))) {
    LOG(WARNING) << "sumo-store: Windows did not answer for the startup task";
    return StartupTask::kFailed;
  }
  return AnswerToEnable(state);
}

}  // namespace sumo_store
