diff --git a/chrome/utility/importer/sumo/chrome_decryptor.cc b/chrome/utility/importer/sumo/chrome_decryptor.cc
new file mode 100644
index 0000000000000000000000000000000000000000..4b1de85f4ed3fdfbc8d6c6a9ce09746ceacb3594
--- /dev/null
+++ b/chrome/utility/importer/sumo/chrome_decryptor.cc
@@ -0,0 +1,31 @@
+// Copyright 2024 AKW Technology Inc
+// Chrome decryption - Linux stub (deferred implementation)
+
+#include "chrome/utility/importer/sumo/chrome_decryptor.h"
+
+#include "base/logging.h"
+#include "build/build_config.h"
+
+namespace sumo_importer {
+
+#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_CHROMEOS)
+
+std::string ExtractChromeKey(const base::FilePath& profile_path,
+                             KeyExtractionResult* result) {
+  LOG(INFO) << "sumo: Linux key extraction not yet implemented";
+  if (result) {
+    *result = KeyExtractionResult::kPlatformNotSupported;
+  }
+  return std::string();
+}
+
+DecryptResult DecryptChromeValue(const std::string& ciphertext,
+                                 const std::string& key,
+                                 std::string* plaintext) {
+  LOG(INFO) << "sumo: Linux decryption not yet implemented";
+  return DecryptResult::kError;
+}
+
+#endif  // BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_CHROMEOS)
+
+}  // namespace sumo_importer
