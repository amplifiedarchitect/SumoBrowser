diff --git a/chrome/browser/sumo/server/server_downloads_unittest.cc b/chrome/browser/sumo/server/server_downloads_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..643b75972b13bb8a61f004a399b593f7582f2d64
--- /dev/null
+++ b/chrome/browser/sumo/server/server_downloads_unittest.cc
@@ -0,0 +1,207 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/server/server_downloads.h"
+
+#include <map>
+#include <optional>
+#include <string>
+#include <string_view>
+
+#include "base/files/file_util.h"
+#include "base/files/scoped_temp_dir.h"
+#include "base/functional/bind.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo {
+namespace {
+
+const base::FilePath::CharType kBinary[] = FILE_PATH_LITERAL("sumo_server");
+
+class ServerDownloadsTest : public testing::Test {
+ protected:
+  void SetUp() override {
+    ASSERT_TRUE(dir_.CreateUniqueTempDir());
+    bundled_.version = base::Version("0.0.10");
+    bundled_.executable = dir_.GetPath().AppendASCII("installed_program");
+    ASSERT_TRUE(base::WriteFile(bundled_.executable, "program"));
+  }
+
+  base::FilePath data() const { return dir_.GetPath().AppendASCII(".sumo"); }
+
+  ServerInstallation Code(std::string_view version) const {
+    return DownloadedCode(data(), bundled_, base::Version(version));
+  }
+
+  // The download of `version` on the disk, ready to run.
+  ServerInstallation AddCode(std::string_view version) {
+    const ServerInstallation code = Code(version);
+    EXPECT_TRUE(base::CreateDirectory(code.resources));
+    EXPECT_TRUE(base::WriteFile(code.code, "code"));
+    EXPECT_TRUE(MarkReady(data(), code));
+    return code;
+  }
+
+  // What a Sumo before release 11 left: a whole program.
+  base::FilePath AddProgram(std::string_view version) {
+    const base::FilePath folder =
+        data().AppendASCII("versions").AppendASCII(version);
+    const base::FilePath bin =
+        folder.AppendASCII("resources").AppendASCII("bin");
+    EXPECT_TRUE(base::CreateDirectory(bin));
+    for (const char* name : {"sumo_server", "sumo_server.exe"}) {
+      EXPECT_TRUE(base::WriteFile(bin.AppendASCII(name), "whole program"));
+    }
+    EXPECT_TRUE(
+        base::WriteFile(data().AppendASCII("current_version"), version));
+    return folder;
+  }
+
+  // Every download is what its folder says, but for `lies_`.
+  std::optional<ServerInstallation> Find() {
+    return FindReadyDownload(
+        data(), base::FilePath(kBinary), bundled_,
+        base::BindRepeating(
+            [](const std::map<std::string, std::string>* lies,
+               const ServerInstallation& download) {
+              const auto lie = lies->find(download.version.GetString());
+              return lie == lies->end() ? download.version
+                                        : base::Version(lie->second);
+            },
+            &lies_));
+  }
+
+  bool Exists(std::string_view path) const {
+    return base::PathExists(data().AppendASCII(path));
+  }
+
+  base::ScopedTempDir dir_;
+  ServerInstallation bundled_;
+  std::map<std::string, std::string> lies_;
+};
+
+TEST_F(ServerDownloadsTest, NothingDownloadedMeansTheInstalledOne) {
+  EXPECT_FALSE(Find());
+}
+
+TEST_F(ServerDownloadsTest, TheInstalledProgramRunsADownloadsCode) {
+  AddCode("0.0.11");
+  const std::optional<ServerInstallation> ready = Find();
+  ASSERT_TRUE(ready);
+  EXPECT_EQ(base::Version("0.0.11"), ready->version);
+  EXPECT_EQ(bundled_.executable, ready->executable);
+  EXPECT_TRUE(base::PathExists(ready->code));
+  EXPECT_FALSE(ready->IsDownloadedProgram());
+}
+
+TEST_F(ServerDownloadsTest, ABrowserUpdateWithANewerServerEndsTheDownload) {
+  AddCode("0.0.11");
+  AddProgram("0.0.9");
+  bundled_.version = base::Version("0.0.12");
+  EXPECT_FALSE(Find());
+  RemoveSupersededDownloads(data(), bundled_, std::nullopt);
+  EXPECT_FALSE(Exists("code"));
+  EXPECT_FALSE(Exists("code_version"));
+  EXPECT_FALSE(Exists("versions"));
+  EXPECT_FALSE(Exists("current_version"));
+}
+
+TEST_F(ServerDownloadsTest, AWrongVersionIsRemoved) {
+  AddCode("0.0.11");
+  lies_["0.0.11"] = "0.0.8";
+  EXPECT_FALSE(Find());
+  EXPECT_FALSE(Exists("code/0.0.11"));
+  EXPECT_FALSE(Exists("code_version"));
+}
+
+TEST_F(ServerDownloadsTest, AMissingFileIsRemoved) {
+  ASSERT_TRUE(base::DeleteFile(AddCode("0.0.11").code));
+  EXPECT_FALSE(Find());
+  EXPECT_FALSE(Exists("code/0.0.11"));
+}
+
+TEST_F(ServerDownloadsTest, AnUnansweredProbeKeepsTheDownload) {
+  AddCode("0.0.11");
+  lies_["0.0.11"] = "";
+  EXPECT_TRUE(Find());
+  EXPECT_TRUE(Exists("code/0.0.11"));
+}
+
+TEST_F(ServerDownloadsTest, AnOlderSumosProgramRunsUntilItsCodeIsHere) {
+  const base::FilePath folder = AddProgram("0.0.11");
+  std::optional<ServerInstallation> ready = Find();
+  ASSERT_TRUE(ready);
+  EXPECT_TRUE(ready->IsDownloadedProgram());
+  EXPECT_TRUE(folder.IsParent(ready->executable));
+  EXPECT_TRUE(base::PathExists(ready->executable));
+  // It runs: it stays.
+  RemoveSupersededDownloads(data(), *ready, ready);
+  EXPECT_TRUE(base::PathExists(ready->executable));
+  EXPECT_TRUE(Exists("current_version"));
+
+  AddCode("0.0.11");
+  ready = Find();
+  ASSERT_TRUE(ready);
+  EXPECT_FALSE(ready->IsDownloadedProgram());
+  RemoveSupersededDownloads(data(), *ready, ready);
+  EXPECT_FALSE(Exists("versions"));
+  EXPECT_FALSE(Exists("current_version"));
+  EXPECT_TRUE(base::PathExists(ready->code));
+}
+
+TEST_F(ServerDownloadsTest, ABrokenProgramGivesWayToOlderCode) {
+  AddCode("0.0.11");
+  AddProgram("0.0.12");
+  lies_["0.0.12"] = "0.0.1";
+  const std::optional<ServerInstallation> ready = Find();
+  ASSERT_TRUE(ready);
+  EXPECT_EQ(base::Version("0.0.11"), ready->version);
+  EXPECT_FALSE(Exists("versions/0.0.12"));
+}
+
+TEST_F(ServerDownloadsTest, OneDownloadStays) {
+  AddProgram("0.0.10");
+  AddProgram("0.0.11");
+  AddCode("0.0.12");
+  const ServerInstallation running = AddCode("0.0.13");
+  RemoveSupersededDownloads(data(), running, running);
+  EXPECT_FALSE(Exists("versions"));
+  EXPECT_FALSE(Exists("code/0.0.12"));
+  EXPECT_TRUE(Exists("code/0.0.13/resources/server.code.gz"));
+  EXPECT_TRUE(Exists("code_version"));
+}
+
+TEST_F(ServerDownloadsTest, ARefusedDownloadAndANewOneStay) {
+  const ServerInstallation refused = AddCode("0.0.11");
+  // Unpacked, not checked yet.
+  ASSERT_TRUE(base::CreateDirectory(Code("0.0.12").resources));
+  RemoveSupersededDownloads(data(), bundled_, refused);
+  EXPECT_TRUE(Exists("code/0.0.11"));
+  EXPECT_TRUE(Exists("code_version"));
+  EXPECT_TRUE(Exists("code/0.0.12"));
+}
+
+TEST_F(ServerDownloadsTest, AnUnknownRunningVersionRemovesNothing) {
+  AddCode("0.0.11");
+  bundled_.version = base::Version();
+  RemoveSupersededDownloads(data(), bundled_, std::nullopt);
+  EXPECT_TRUE(Exists("code/0.0.11"));
+}
+
+TEST_F(ServerDownloadsTest, RemovingAnOldDownloadKeepsANewersMarker) {
+  const ServerInstallation old = AddCode("0.0.11");
+  AddCode("0.0.12");
+  RemoveDownload(data(), old);
+  EXPECT_FALSE(Exists("code/0.0.11"));
+  EXPECT_EQ(base::Version("0.0.12"), Find()->version);
+}
+
+TEST_F(ServerDownloadsTest, TheRuntimesVersionIsReadFromItsFile) {
+  EXPECT_FALSE(ReadRuntimeVersion(dir_.GetPath()).IsValid());
+  ASSERT_TRUE(base::WriteFile(dir_.GetPath().AppendASCII("bun_version.txt"),
+                              "1.3.10\n"));
+  EXPECT_EQ(base::Version("1.3.10"), ReadRuntimeVersion(dir_.GetPath()));
+}
+
+}  // namespace
+}  // namespace sumo
