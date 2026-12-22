diff --git a/chrome/browser/sumo/server/sumo_database_key.cc b/chrome/browser/sumo/server/sumo_database_key.cc
new file mode 100644
index 0000000000000000000000000000000000000000..8a61fee64b73a8fb8856c905d34da3dc857cd469
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_database_key.cc
@@ -0,0 +1,134 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#include "chrome/browser/sumo/server/sumo_database_key.h"
+
+#include <algorithm>
+#include <array>
+#include <cstdint>
+#include <string_view>
+
+#include "base/files/file_path.h"
+#include "base/files/file_util.h"
+#include "base/files/important_file_writer.h"
+#include "base/rand_util.h"
+#include "base/strings/string_number_conversions.h"
+#include "base/strings/string_util.h"
+#include "build/build_config.h"
+#include "components/os_crypt/async/common/encryptor.h"
+
+#if BUILDFLAG(IS_WIN)
+#include <windows.h>
+
+#include <dpapi.h>
+#endif
+
+namespace sumo_server {
+
+namespace {
+
+constexpr size_t kMaxKeyFileSize = 4096;
+
+enum class Unwrapped { kOk, kNotNow, kLost };
+
+bool IsKey(std::string_view key) {
+  return key.size() == 64 &&
+         std::ranges::all_of(key, [](char c) { return base::IsHexDigit(c); });
+}
+
+#if BUILDFLAG(IS_WIN)
+// For the Windows user, not through the Encryptor: its key on Windows is kept
+// per profile, and another profile of the same user must open this too.
+bool Wrap(const os_crypt_async::Encryptor&,
+          const std::string& key,
+          std::string* wrapped) {
+  DATA_BLOB in = {static_cast<DWORD>(key.size()),
+                  reinterpret_cast<BYTE*>(const_cast<char*>(key.data()))};
+  DATA_BLOB out = {};
+  if (!::CryptProtectData(&in, L"", nullptr, nullptr, nullptr,
+                          CRYPTPROTECT_UI_FORBIDDEN, &out)) {
+    return false;
+  }
+  wrapped->assign(reinterpret_cast<const char*>(out.pbData), out.cbData);
+  ::LocalFree(out.pbData);
+  return true;
+}
+
+Unwrapped Unwrap(const os_crypt_async::Encryptor&,
+                 const std::string& wrapped,
+                 std::string* key) {
+  DATA_BLOB in = {static_cast<DWORD>(wrapped.size()),
+                  reinterpret_cast<BYTE*>(const_cast<char*>(wrapped.data()))};
+  DATA_BLOB out = {};
+  if (!::CryptUnprotectData(&in, nullptr, nullptr, nullptr, nullptr,
+                            CRYPTPROTECT_UI_FORBIDDEN, &out)) {
+    return Unwrapped::kLost;
+  }
+  key->assign(reinterpret_cast<const char*>(out.pbData), out.cbData);
+  ::SecureZeroMemory(out.pbData, out.cbData);
+  ::LocalFree(out.pbData);
+  return Unwrapped::kOk;
+}
+#else
+bool Wrap(const os_crypt_async::Encryptor& encryptor,
+          const std::string& key,
+          std::string* wrapped) {
+  return encryptor.EncryptString(key, wrapped);
+}
+
+Unwrapped Unwrap(const os_crypt_async::Encryptor& encryptor,
+                 const std::string& wrapped,
+                 std::string* key) {
+  os_crypt_async::Encryptor::DecryptFlags flags;
+  if (encryptor.DecryptString(wrapped, key, &flags)) {
+    return Unwrapped::kOk;
+  }
+  return flags.temporarily_unavailable ? Unwrapped::kNotNow : Unwrapped::kLost;
+}
+#endif
+
+// kOk only for a well-formed key.
+Unwrapped Read(const base::FilePath& key_file,
+               const os_crypt_async::Encryptor& encryptor,
+               std::string* key) {
+  std::string wrapped;
+  if (!base::ReadFileToStringWithMaxSize(key_file, &wrapped, kMaxKeyFileSize) ||
+      wrapped.empty()) {
+    return Unwrapped::kLost;
+  }
+  const Unwrapped result = Unwrap(encryptor, wrapped, key);
+  return result == Unwrapped::kOk && !IsKey(*key) ? Unwrapped::kLost : result;
+}
+
+}  // namespace
+
+std::string LoadOrCreateDatabaseKey(
+    const base::FilePath& key_file,
+    const os_crypt_async::Encryptor& encryptor) {
+  std::string key;
+  switch (Read(key_file, encryptor, &key)) {
+    case Unwrapped::kOk:
+      return key;
+    case Unwrapped::kNotNow:
+      return std::string();
+    case Unwrapped::kLost:
+      // No key yet, or one lost for good (the folder came from another
+      // computer or user): nothing can read what it sealed. A new key lets
+      // the user sign in again.
+      break;
+  }
+  std::array<uint8_t, 32> bytes;
+  base::RandBytes(bytes);
+  std::string wrapped;
+  if (!Wrap(encryptor, base::ToLowerASCII(base::HexEncode(bytes)), &wrapped) ||
+      !base::CreateDirectory(key_file.DirName()) ||
+      !base::ImportantFileWriter::WriteFileAtomically(key_file, wrapped)) {
+    return std::string();
+  }
+  // Read back: when another Sumo wrote its key at the same moment, both use
+  // the one that stayed.
+  return Read(key_file, encryptor, &key) == Unwrapped::kOk ? key
+                                                           : std::string();
+}
+
+}  // namespace sumo_server
