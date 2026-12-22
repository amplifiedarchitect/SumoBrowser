diff --git a/chrome/utility/importer/sumo/chrome_extensions_importer.h b/chrome/utility/importer/sumo/chrome_extensions_importer.h
new file mode 100644
index 0000000000000000000000000000000000000000..7e45a7dd9b397df8e2c80a4faa57122fe7c57609
--- /dev/null
+++ b/chrome/utility/importer/sumo/chrome_extensions_importer.h
@@ -0,0 +1,23 @@
+// Copyright 2024 AKW Technology Inc
+// Chrome extensions importer
+
+#ifndef CHROME_UTILITY_IMPORTER_SUMO_CHROME_EXTENSIONS_IMPORTER_H_
+#define CHROME_UTILITY_IMPORTER_SUMO_CHROME_EXTENSIONS_IMPORTER_H_
+
+#include <string>
+#include <vector>
+
+#include "base/files/file_path.h"
+
+namespace sumo_importer {
+
+// Imports extension IDs from Chrome's preferences files.
+// Only imports user-installed extensions from the Chrome Web Store.
+// |profile_path| should be the Chrome profile directory (e.g., .../Default)
+// Returns a vector of extension IDs. Returns empty vector on failure.
+std::vector<std::string> ImportChromeExtensions(
+    const base::FilePath& profile_path);
+
+}  // namespace sumo_importer
+
+#endif  // CHROME_UTILITY_IMPORTER_SUMO_CHROME_EXTENSIONS_IMPORTER_H_
