diff --git a/chrome/browser/sumo/server/sumo_database_key_unittest.cc b/chrome/browser/sumo/server/sumo_database_key_unittest.cc
new file mode 100644
index 0000000000000000000000000000000000000000..9706060754913d1d7a0d8959fb9c480117deaeaa
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_database_key_unittest.cc
@@ -0,0 +1,78 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/server/sumo_database_key.h"
+
+#include <string>
+
+#include "base/files/file_path.h"
+#include "base/files/file_util.h"
+#include "base/files/scoped_temp_dir.h"
+#include "build/build_config.h"
+#include "components/os_crypt/async/browser/test_utils.h"
+#include "components/os_crypt/async/common/encryptor.h"
+#include "testing/gtest/include/gtest/gtest.h"
+
+namespace sumo_server {
+
+class SumoDatabaseKeyTest : public testing::Test {
+ protected:
+  void SetUp() override {
+    ASSERT_TRUE(dir_.CreateUniqueTempDir());
+    // The db folder does not exist before the first launch.
+    file_ = dir_.GetPath().AppendASCII("db").AppendASCII(kDatabaseKeyFileName);
+  }
+
+  std::string Stored() {
+    std::string stored;
+    base::ReadFileToString(file_, &stored);
+    return stored;
+  }
+
+  base::ScopedTempDir dir_;
+  base::FilePath file_;
+};
+
+TEST_F(SumoDatabaseKeyTest, TheKeyIsMadeOnceAndNeverStoredAsItIs) {
+  const auto encryptor = os_crypt_async::GetTestEncryptorForTesting();
+  const std::string key = LoadOrCreateDatabaseKey(file_, *encryptor);
+  ASSERT_EQ(64u, key.size());
+
+  const std::string stored = Stored();
+  ASSERT_FALSE(stored.empty());
+  EXPECT_EQ(std::string::npos, stored.find(key));
+
+  EXPECT_EQ(key, LoadOrCreateDatabaseKey(file_, *encryptor));
+  EXPECT_EQ(stored, Stored());
+}
+
+TEST_F(SumoDatabaseKeyTest, ADamagedFileIsReplaced) {
+  ASSERT_TRUE(base::CreateDirectory(file_.DirName()));
+  ASSERT_TRUE(base::WriteFile(file_, "not a wrapped key"));
+  const auto encryptor = os_crypt_async::GetTestEncryptorForTesting();
+  const std::string key = LoadOrCreateDatabaseKey(file_, *encryptor);
+  EXPECT_EQ(64u, key.size());
+  EXPECT_EQ(key, LoadOrCreateDatabaseKey(file_, *encryptor));
+}
+
+#if BUILDFLAG(IS_WIN)
+// Windows wraps for the user, not with the profile's key: a second profile of
+// the same user opens the same database.
+TEST_F(SumoDatabaseKeyTest, AnotherProfileOfTheUserReadsTheSameKey) {
+  const std::string key = LoadOrCreateDatabaseKey(
+      file_, *os_crypt_async::GetTestEncryptorForTesting());
+  EXPECT_EQ(key, LoadOrCreateDatabaseKey(
+                     file_, *os_crypt_async::GetTestEncryptorForTesting()));
+}
+#else
+TEST_F(SumoDatabaseKeyTest, AKeyLostForGoodIsReplaced) {
+  const std::string first = LoadOrCreateDatabaseKey(
+      file_, *os_crypt_async::GetTestEncryptorForTesting());
+  const std::string second = LoadOrCreateDatabaseKey(
+      file_, *os_crypt_async::GetTestEncryptorForTesting());
+  EXPECT_EQ(64u, second.size());
+  EXPECT_NE(first, second);
+}
+#endif
+
+}  // namespace sumo_server
