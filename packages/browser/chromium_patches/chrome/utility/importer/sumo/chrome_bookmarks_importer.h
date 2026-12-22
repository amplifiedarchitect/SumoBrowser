diff --git a/chrome/utility/importer/sumo/chrome_bookmarks_importer.h b/chrome/utility/importer/sumo/chrome_bookmarks_importer.h
new file mode 100644
index 0000000000000000000000000000000000000000..53bc77370f4683ad3ab8eb6a9f6a8bc61f103e38
--- /dev/null
+++ b/chrome/utility/importer/sumo/chrome_bookmarks_importer.h
@@ -0,0 +1,33 @@
+// Copyright 2024 AKW Technology Inc
+// Chrome bookmarks importer
+
+#ifndef CHROME_UTILITY_IMPORTER_SUMO_CHROME_BOOKMARKS_IMPORTER_H_
+#define CHROME_UTILITY_IMPORTER_SUMO_CHROME_BOOKMARKS_IMPORTER_H_
+
+#include <vector>
+
+#include "base/files/file_path.h"
+#include "components/favicon_base/favicon_usage_data.h"
+#include "components/user_data_importer/common/imported_bookmark_entry.h"
+
+namespace sumo_importer {
+
+// Result of bookmark import operation containing both bookmarks and favicons.
+struct ChromeBookmarksResult {
+  ChromeBookmarksResult();
+  ~ChromeBookmarksResult();
+  ChromeBookmarksResult(ChromeBookmarksResult&&);
+  ChromeBookmarksResult& operator=(ChromeBookmarksResult&&);
+
+  std::vector<user_data_importer::ImportedBookmarkEntry> bookmarks;
+  favicon_base::FaviconUsageDataList favicons;
+};
+
+// Imports bookmarks and favicons from Chrome.
+// |profile_path| should be the Chrome profile directory (e.g., .../Default)
+// Returns bookmarks and associated favicons. Returns empty result on failure.
+ChromeBookmarksResult ImportChromeBookmarks(const base::FilePath& profile_path);
+
+}  // namespace sumo_importer
+
+#endif  // CHROME_UTILITY_IMPORTER_SUMO_CHROME_BOOKMARKS_IMPORTER_H_
