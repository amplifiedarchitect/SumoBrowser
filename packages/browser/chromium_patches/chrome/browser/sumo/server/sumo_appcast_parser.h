diff --git a/chrome/browser/sumo/server/sumo_appcast_parser.h b/chrome/browser/sumo/server/sumo_appcast_parser.h
new file mode 100644
index 0000000000000000000000000000000000000000..624b44283e6e524ac836eeaf8c44d4ef6ee58f57
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_appcast_parser.h
@@ -0,0 +1,92 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_SERVER_SUMO_APPCAST_PARSER_H_
+#define CHROME_BROWSER_SUMO_SERVER_SUMO_APPCAST_PARSER_H_
+
+#include <optional>
+#include <string>
+#include <vector>
+
+#include "base/time/time.h"
+#include "base/version.h"
+
+namespace sumo_server {
+
+// Represents a single download in an appcast item: an enclosure, for one
+// OS/architecture combination, or the server's code, for all of them.
+struct AppcastEnclosure {
+  AppcastEnclosure();
+  ~AppcastEnclosure();
+  AppcastEnclosure(const AppcastEnclosure&);
+  AppcastEnclosure& operator=(const AppcastEnclosure&);
+  AppcastEnclosure(AppcastEnclosure&&);
+  AppcastEnclosure& operator=(AppcastEnclosure&&);
+
+  std::string url;
+  std::string os;         // "macos", "linux", "windows"
+  std::string arch;       // "arm64", "x86_64"
+  std::string signature;  // Ed25519 signature (base64)
+  int64_t length = 0;
+  // The oldest runtime the code works with (sumo:runtime).
+  base::Version runtime;
+};
+
+// Represents a single item (version) in an appcast feed.
+struct AppcastItem {
+  AppcastItem();
+  ~AppcastItem();
+  AppcastItem(const AppcastItem&);
+  AppcastItem& operator=(const AppcastItem&);
+  AppcastItem(AppcastItem&&);
+  AppcastItem& operator=(AppcastItem&&);
+
+  base::Version version;
+  // The oldest Sumo this version works with (sumo:minimumBrowserVersion). Unset
+  // when the feed names none; set but invalid when it names one that can't be
+  // read, which SupportsBrowser() refuses.
+  std::optional<base::Version> min_browser_version;
+  base::Time pub_date;
+  std::vector<AppcastEnclosure> enclosures;
+  // The server's code alone, which the installed program runs (sumo:code).
+  std::optional<AppcastEnclosure> code;
+};
+
+// Parses Sparkle-style appcast XML to extract version and download information.
+//
+// Expected XML format:
+// <rss xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
+//   <channel>
+//     <item>
+//       <sparkle:version>0.30.0</sparkle:version>
+//       <pubDate>Wed, 13 Nov 2025 17:30:00 -0700</pubDate>
+//       <enclosure
+//         url="https://..."
+//         sparkle:os="macos"
+//         sparkle:arch="arm64"
+//         sparkle:edSignature="base64..."
+//         length="12345678"
+//         type="application/zip"/>
+//       <sumo:code url="https://..." sumo:runtime="1.3.10"
+//         sparkle:edSignature="base64..." length="1234567"/>
+//     </item>
+//   </channel>
+// </rss>
+class SumoAppcastParser {
+ public:
+  // Parses the given XML string and returns the latest (first) item.
+  // Returns std::nullopt if parsing fails or no valid items are found.
+  static std::optional<AppcastItem> ParseLatestItem(const std::string& xml);
+
+  // Parses all items from the appcast XML.
+  // Returns empty vector if parsing fails.
+  static std::vector<AppcastItem> ParseAllItems(const std::string& xml);
+
+ private:
+  SumoAppcastParser() = delete;
+};
+
+}  // namespace sumo_server
+
+#endif  // CHROME_BROWSER_SUMO_SERVER_SUMO_APPCAST_PARSER_H_
