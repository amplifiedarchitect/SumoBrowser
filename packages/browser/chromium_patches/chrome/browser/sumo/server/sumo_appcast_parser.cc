diff --git a/chrome/browser/sumo/server/sumo_appcast_parser.cc b/chrome/browser/sumo/server/sumo_appcast_parser.cc
new file mode 100644
index 0000000000000000000000000000000000000000..e7a8d1c8399e6b90cf899e40346b89cf9b15699a
--- /dev/null
+++ b/chrome/browser/sumo/server/sumo_appcast_parser.cc
@@ -0,0 +1,192 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/server/sumo_appcast_parser.h"
+
+#include <map>
+
+#include "base/logging.h"
+#include "base/strings/string_number_conversions.h"
+#include "base/strings/string_util.h"
+#include "base/time/time.h"
+#include "third_party/libxml/chromium/xml_reader.h"
+
+namespace sumo_server {
+
+// AppcastEnclosure
+AppcastEnclosure::AppcastEnclosure() = default;
+AppcastEnclosure::~AppcastEnclosure() = default;
+AppcastEnclosure::AppcastEnclosure(const AppcastEnclosure&) = default;
+AppcastEnclosure& AppcastEnclosure::operator=(const AppcastEnclosure&) =
+    default;
+AppcastEnclosure::AppcastEnclosure(AppcastEnclosure&&) = default;
+AppcastEnclosure& AppcastEnclosure::operator=(AppcastEnclosure&&) = default;
+
+// AppcastItem
+AppcastItem::AppcastItem() = default;
+AppcastItem::~AppcastItem() = default;
+AppcastItem::AppcastItem(const AppcastItem&) = default;
+AppcastItem& AppcastItem::operator=(const AppcastItem&) = default;
+AppcastItem::AppcastItem(AppcastItem&&) = default;
+AppcastItem& AppcastItem::operator=(AppcastItem&&) = default;
+
+namespace {
+
+// Parses an RFC 2822 date string (used in RSS pubDate).
+// Example: "Wed, 13 Nov 2025 17:30:00 -0700"
+base::Time ParseRFC2822Date(const std::string& date_str) {
+  base::Time time;
+  // Try parsing with timezone
+  if (base::Time::FromString(date_str.c_str(), &time)) {
+    return time;
+  }
+  // Return epoch if parsing fails
+  return base::Time();
+}
+
+// Parses an <enclosure> or <sumo:code> element's attributes.
+AppcastEnclosure ParseEnclosureFromAttributes(
+    const std::map<std::string, std::string>& attrs) {
+  AppcastEnclosure enclosure;
+
+  auto it = attrs.find("url");
+  if (it != attrs.end()) {
+    enclosure.url = it->second;
+  }
+
+  // Try both namespaced and non-namespaced attribute names
+  it = attrs.find("sparkle:os");
+  if (it != attrs.end()) {
+    enclosure.os = it->second;
+  }
+
+  it = attrs.find("sparkle:arch");
+  if (it != attrs.end()) {
+    enclosure.arch = it->second;
+  }
+
+  it = attrs.find("sparkle:edSignature");
+  if (it != attrs.end()) {
+    enclosure.signature = it->second;
+  }
+
+  it = attrs.find("length");
+  if (it != attrs.end()) {
+    base::StringToInt64(it->second, &enclosure.length);
+  }
+
+  it = attrs.find("sumo:runtime");
+  if (it != attrs.end()) {
+    enclosure.runtime = base::Version(it->second);
+  }
+
+  return enclosure;
+}
+
+}  // namespace
+
+// static
+std::optional<AppcastItem> SumoAppcastParser::ParseLatestItem(
+    const std::string& xml) {
+  std::vector<AppcastItem> items = ParseAllItems(xml);
+  if (items.empty()) {
+    return std::nullopt;
+  }
+  return std::move(items[0]);
+}
+
+// static
+std::vector<AppcastItem> SumoAppcastParser::ParseAllItems(
+    const std::string& xml) {
+  std::vector<AppcastItem> items;
+
+  XmlReader reader;
+  if (!reader.Load(xml)) {
+    LOG(WARNING) << "sumo: Failed to load appcast XML";
+    return items;
+  }
+
+  // State machine for parsing
+  bool in_channel = false;
+  bool in_item = false;
+  AppcastItem current_item;
+  int item_depth = 0;
+
+  bool more = reader.Read();
+  while (more) {
+    // ReadElementContent() stops on the node after the element; reading on from
+    // there would skip that node (a feed without line breaks lost its
+    // <enclosure>).
+    bool advanced = false;
+    std::string node_name = reader.NodeName();
+    int depth = reader.Depth();
+
+    if (reader.IsElement() || reader.IsEmptyElement()) {
+      // Opening or self-closing tag
+      if (node_name == "channel") {
+        in_channel = true;
+      } else if (node_name == "item" && in_channel) {
+        in_item = true;
+        item_depth = depth;
+        current_item = AppcastItem();
+      } else if (in_item) {
+        if (node_name == "version" || node_name == "sparkle:version") {
+          std::string version_str;
+          advanced = true;
+          if (reader.ReadElementContent(&version_str)) {
+            current_item.version = base::Version(version_str);
+          }
+        } else if (node_name == "minimumBrowserVersion") {
+          // NodeName() is the local name: sumo:minimumBrowserVersion.
+          std::string version_str;
+          advanced = true;
+          const bool read = reader.ReadElementContent(&version_str);
+          current_item.min_browser_version =
+              read ? base::Version(std::string(base::TrimWhitespaceASCII(
+                         version_str, base::TRIM_ALL)))
+                   : base::Version();
+        } else if (node_name == "pubDate") {
+          std::string date_str;
+          advanced = true;
+          if (reader.ReadElementContent(&date_str)) {
+            current_item.pub_date = ParseRFC2822Date(date_str);
+          }
+        } else if (node_name == "enclosure" || node_name == "code") {
+          std::map<std::string, std::string> attrs;
+          if (reader.GetAllNodeAttributes(&attrs)) {
+            AppcastEnclosure enclosure = ParseEnclosureFromAttributes(attrs);
+            if (enclosure.url.empty()) {
+              // Nothing to download.
+            } else if (node_name == "code") {
+              current_item.code = std::move(enclosure);
+            } else {
+              current_item.enclosures.push_back(std::move(enclosure));
+            }
+          }
+        }
+      }
+    } else if (reader.IsClosingElement()) {
+      // Closing tag
+      if (node_name == "channel") {
+        in_channel = false;
+      } else if (node_name == "item" && in_item && depth == item_depth) {
+        in_item = false;
+        if (current_item.version.IsValid() &&
+            (current_item.code || !current_item.enclosures.empty())) {
+          items.push_back(std::move(current_item));
+        } else {
+          LOG(WARNING) << "sumo: Skipping invalid appcast item (no valid "
+                       << "version or download)";
+        }
+        current_item = AppcastItem();
+      }
+    }
+    more = advanced || reader.Read();
+  }
+
+  VLOG(1) << "sumo: Parsed " << items.size() << " appcast items";
+  return items;
+}
+
+}  // namespace sumo_server
