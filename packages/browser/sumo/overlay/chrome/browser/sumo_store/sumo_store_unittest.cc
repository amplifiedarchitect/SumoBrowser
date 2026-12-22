// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_store/sumo_store.h"

#include "testing/gtest/include/gtest/gtest.h"

namespace sumo_store {

namespace {

using ABI::Windows::ApplicationModel::StartupTaskState;

TEST(SumoStoreTest, SaysWhenWindowsKeepsTheStartupTaskOff) {
  EXPECT_EQ(StartupTask::kOn,
            AnswerToEnable(StartupTaskState::StartupTaskState_Enabled));
  EXPECT_EQ(StartupTask::kOn,
            AnswerToEnable(StartupTaskState::StartupTaskState_EnabledByPolicy));
  EXPECT_EQ(StartupTask::kBlocked,
            AnswerToEnable(StartupTaskState::StartupTaskState_DisabledByUser));
  EXPECT_EQ(
      StartupTask::kBlocked,
      AnswerToEnable(StartupTaskState::StartupTaskState_DisabledByPolicy));
  EXPECT_EQ(StartupTask::kBlocked,
            AnswerToEnable(StartupTaskState::StartupTaskState_Disabled));
}

// Every other install writes the Run entry instead.
TEST(SumoStoreTest, OutsideAPackageThereIsNoStartupTask) {
  EXPECT_FALSE(IsPackaged());
  EXPECT_EQ(StartupTask::kFailed, SetStartupTask(true));
  EXPECT_EQ(StartupTask::kFailed, SetStartupTask(false));
}

}  // namespace

}  // namespace sumo_store
