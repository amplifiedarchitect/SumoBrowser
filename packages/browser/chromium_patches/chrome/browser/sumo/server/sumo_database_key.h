diff --git a/chrome/browser/sumo/server/sumo_database_key.h b/chrome/browser/sumo/server/sumo_database_key.h
new file mode 100644
index 0000000000000000000000000000000000000000..dd1ce6de822585f3ed8e1f98bea93753dbeeda0b
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_database_key.h
@@ -0,0 +1,37 @@
+// Copyright 2026 Amplified Architect
+// SPDX-License-Identifier: AGPL-3.0-or-later
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_DATABASE_KEY_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_DATABASE_KEY_H_
+
+#include <string>
+
+namespace base {
+class FilePath;
+}
+
+namespace os_crypt_async {
+class Encryptor;
+}
+
+namespace sumo_server {
+
+// The agent server's environment variable that carries the key it seals its
+// database's secrets with (sign-in tokens, provider keys).
+inline constexpr char kDatabaseKeyEnv[] = "SUMO_DATABASE_KEY";
+
+// The key's file, beside the database it is for. Every Sumo profile of one
+// user of the computer shares that database, so the key is kept with it and
+// not in a profile; it is stored wrapped for that user, never as it is.
+inline constexpr char kDatabaseKeyFileName[] = "secret.key";
+
+// Blocking. The database key for this launch, 64 hex characters: the one in
+// `key_file`, or a new one stored there now. Empty when the stored key cannot
+// be unwrapped at the moment: it is kept, and the agent server runs this once
+// without a key, reading what the key sealed as missing.
+std::string LoadOrCreateDatabaseKey(const base::FilePath& key_file,
+                                    const os_crypt_async::Encryptor& encryptor);
+
+}  // namespace sumo_server
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_DATABASE_KEY_H_
