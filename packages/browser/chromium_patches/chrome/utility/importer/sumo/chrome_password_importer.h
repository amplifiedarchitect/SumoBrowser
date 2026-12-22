diff --git a/chrome/utility/importer/sumo/chrome_password_importer.h b/chrome/utility/importer/sumo/chrome_password_importer.h
new file mode 100644
index 0000000000000000000000000000000000000000..e8e897795770fc0577cb2970f1ee2e814a9b4fa8
--- /dev/null
+++ b/chrome/utility/importer/sumo/chrome_password_importer.h
@@ -0,0 +1,25 @@
+// Copyright 2024 AKW Technology Inc
+// Chrome password importer interface
+
+#ifndef CHROME_UTILITY_IMPORTER_SUMO_CHROME_PASSWORD_IMPORTER_H_
+#define CHROME_UTILITY_IMPORTER_SUMO_CHROME_PASSWORD_IMPORTER_H_
+
+#include <string>
+#include <vector>
+
+#include "base/files/file_path.h"
+#include "components/user_data_importer/common/importer_data_types.h"
+
+namespace sumo_importer {
+
+// Import passwords from Chrome's Login Data database.
+// |profile_path| should be the Chrome profile directory (e.g., .../Default)
+// Returns a vector of ImportedPasswordForm structs.
+// On failure, returns an empty vector.
+std::vector<user_data_importer::ImportedPasswordForm> ImportChromePasswords(
+    const base::FilePath& profile_path,
+    const std::string& encryption_key);
+
+}  // namespace sumo_importer
+
+#endif  // CHROME_UTILITY_IMPORTER_SUMO_CHROME_PASSWORD_IMPORTER_H_
