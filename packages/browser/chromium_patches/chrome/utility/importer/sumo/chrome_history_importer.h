diff --git a/chrome/utility/importer/sumo/chrome_history_importer.h b/chrome/utility/importer/sumo/chrome_history_importer.h
new file mode 100644
index 0000000000000000000000000000000000000000..b8403573a8312447cefe7797ac1a78a9bf234918
--- /dev/null
+++ b/chrome/utility/importer/sumo/chrome_history_importer.h
@@ -0,0 +1,22 @@
+// Copyright 2024 AKW Technology Inc
+// Chrome history importer
+
+#ifndef CHROME_UTILITY_IMPORTER_SUMO_CHROME_HISTORY_IMPORTER_H_
+#define CHROME_UTILITY_IMPORTER_SUMO_CHROME_HISTORY_IMPORTER_H_
+
+#include <vector>
+
+#include "base/files/file_path.h"
+#include "components/user_data_importer/common/importer_url_row.h"
+
+namespace sumo_importer {
+
+// Imports browsing history from Chrome's History database.
+// |profile_path| should be the Chrome profile directory (e.g., .../Default)
+// Returns a vector of ImporterURLRow. Returns empty vector on failure.
+std::vector<user_data_importer::ImporterURLRow> ImportChromeHistory(
+    const base::FilePath& profile_path);
+
+}  // namespace sumo_importer
+
+#endif  // CHROME_UTILITY_IMPORTER_SUMO_CHROME_HISTORY_IMPORTER_H_
