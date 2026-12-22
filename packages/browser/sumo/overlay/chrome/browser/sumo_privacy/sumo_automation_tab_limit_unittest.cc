// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_privacy/sumo_automation_tab_limit.h"

#include "testing/gtest/include/gtest/gtest.h"

namespace sumo_privacy {

class SumoAutomationTabLimitTest : public testing::Test {
 protected:
  void SetUp() override { ResetAutomationTabLimitForTesting(); }
  void TearDown() override { ResetAutomationTabLimitForTesting(); }
  const base::TimeTicks t0_ = base::TimeTicks() + base::Seconds(100);
};

TEST_F(SumoAutomationTabLimitTest, FiveQuickOpensPassTheSixthIsRefused) {
  for (int i = 0; i < kAutomationTabBurst; ++i) {
    EXPECT_FALSE(CheckAutomationTabOpenAt(true, t0_ + base::Milliseconds(i)));
  }
  std::optional<std::string> refusal =
      CheckAutomationTabOpenAt(true, t0_ + base::Milliseconds(10));
  ASSERT_TRUE(refusal);
  EXPECT_NE(refusal->find("Wait 10 s"), std::string::npos) << *refusal;
}

TEST_F(SumoAutomationTabLimitTest, AllowedAgainOnceTheWindowPasses) {
  for (int i = 0; i < kAutomationTabBurst; ++i) {
    EXPECT_FALSE(CheckAutomationTabOpenAt(true, t0_));
  }
  EXPECT_TRUE(CheckAutomationTabOpenAt(true, t0_ + base::Seconds(9)));
  EXPECT_FALSE(CheckAutomationTabOpenAt(true, t0_ + kAutomationTabWindow));
}

TEST_F(SumoAutomationTabLimitTest, RefusalsDoNotCount) {
  for (int i = 0; i < kAutomationTabBurst; ++i) {
    EXPECT_FALSE(CheckAutomationTabOpenAt(true, t0_));
  }
  // A loop that keeps asking is refused every time inside the window.
  for (int i = 1; i < 50; ++i) {
    EXPECT_TRUE(CheckAutomationTabOpenAt(true, t0_ + base::Milliseconds(i)));
  }
  EXPECT_FALSE(CheckAutomationTabOpenAt(true, t0_ + kAutomationTabWindow));
}

TEST_F(SumoAutomationTabLimitTest, SteadyPaceIsNeverRefused) {
  // One new tab every 2 s (an agent working page by page) never hits it.
  for (int i = 0; i < 60; ++i) {
    EXPECT_FALSE(CheckAutomationTabOpenAt(true, t0_ + base::Seconds(2 * i)));
  }
}

TEST_F(SumoAutomationTabLimitTest, SwitchedOffNeverRefuses) {
  for (int i = 0; i < 50; ++i) {
    EXPECT_FALSE(CheckAutomationTabOpenAt(false, t0_));
  }
}

}  // namespace sumo_privacy
