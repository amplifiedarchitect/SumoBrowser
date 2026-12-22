// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/installer/sumo_login/login_entries.h"

#include <windows.h>

#include <set>
#include <string>

#include "base/files/file_path.h"
#include "base/test/test_reg_util_win.h"
#include "base/win/registry.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace sumo_login {

namespace {

constexpr wchar_t kRunKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr wchar_t kApprovedKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\"
    L"Run";
constexpr wchar_t kInstall[] = L"C:\\Users\\Zoë\\AppData\\Local\\Sumo\\Application";

// The registry of the test is its own: nothing here reaches this user's.
class LoginEntriesTest : public testing::Test {
 protected:
  void SetUp() override {
    ASSERT_NO_FATAL_FAILURE(registry_.OverrideRegistry(HKEY_CURRENT_USER));
  }

  void Add(const wchar_t* name, const std::wstring& command) {
    base::win::RegKey run(HKEY_CURRENT_USER, kRunKey, KEY_WRITE);
    ASSERT_EQ(ERROR_SUCCESS, run.WriteValue(name, command.c_str()));
    // As Windows notes an entry the user switched off.
    base::win::RegKey approved(HKEY_CURRENT_USER, kApprovedKey, KEY_WRITE);
    const DWORD off[3] = {3, 0, 0};
    ASSERT_EQ(ERROR_SUCCESS,
              approved.WriteValue(name, off, sizeof(off), REG_BINARY));
  }

  std::set<std::wstring> Names(const wchar_t* key) {
    std::set<std::wstring> names;
    for (base::win::RegistryValueIterator it(HKEY_CURRENT_USER, key);
         it.Valid(); ++it) {
      names.insert(it.Name());
    }
    return names;
  }

 private:
  registry_util::RegistryOverrideManager registry_;
};

TEST_F(LoginEntriesTest, RemovesEachEntryOfThisInstallOnly) {
  const std::wstring install = kInstall;
  Add(L"Sumo", L"\"" + install +
                   L"\\sumo.exe\" --no-startup-window --sumo-start-in-tray");
  Add(L"Sumo 1234567", L"\"" + install +
                           L"\\sumo.exe\" --no-startup-window "
                           L"--sumo-start-in-tray --user-data-dir=\"D:\\Two\"");
  // The helper's own entry, which older versions wrote.
  Add(L"SumoLink",
      L"\"" + install + L"\\160.6.8195.35\\SumoLink\\sumo-link.exe\" run");

  Add(L"Sumo 7654321",
      L"\"C:\\Users\\Zoë\\AppData\\Local\\Sumo-160\\Application\\sumo.exe\" "
      L"--no-startup-window --sumo-start-in-tray");
  Add(L"Sumo 2222222", L"\"" + install +
                           L" two\\sumo.exe\" --no-startup-window "
                           L"--user-data-dir=\"" +
                           install + L"\\profile\"");
  Add(L"Another program", L"D:\\Tools\\other.exe \"" + install + L"\"");
  Add(L"Empty", L"");

  RemoveEntriesOf(base::FilePath(kInstall));

  const std::set<std::wstring> left = {L"Sumo 7654321", L"Sumo 2222222",
                                       L"Another program", L"Empty"};
  EXPECT_EQ(left, Names(kRunKey));
  EXPECT_EQ(left, Names(kApprovedKey));
}

TEST_F(LoginEntriesTest, FindsTheEntryWhateverItsCase) {
  Add(L"Sumo", L"c:\\users\\ZOË\\appdata\\local\\sumo\\application\\SUMO.exe");
  RemoveEntriesOf(base::FilePath(kInstall).AsEndingWithSeparator());
  EXPECT_TRUE(Names(kRunKey).empty());
}

TEST_F(LoginEntriesTest, WithoutAnInstallFolderNothingGoes) {
  Add(L"Sumo", L"\"C:\\Sumo\\sumo.exe\"");
  RemoveEntriesOf(base::FilePath());
  EXPECT_EQ(std::set<std::wstring>{L"Sumo"}, Names(kRunKey));
}

}  // namespace

}  // namespace sumo_login
