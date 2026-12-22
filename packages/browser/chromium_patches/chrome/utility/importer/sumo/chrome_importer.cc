diff --git a/chrome/utility/importer/sumo/chrome_importer.cc b/chrome/utility/importer/sumo/chrome_importer.cc
new file mode 100644
index 0000000000000000000000000000000000000000..fb148fa26a306e593838c8f81c4aa1145627d371
--- /dev/null
+++ b/chrome/utility/importer/sumo/chrome_importer.cc
@@ -0,0 +1,225 @@
+// Copyright 2023 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/utility/importer/sumo/chrome_importer.h"
+
+#include "base/logging.h"
+#include "chrome/common/importer/importer_bridge.h"
+#include "chrome/grit/generated_resources.h"
+#include "chrome/utility/importer/sumo/chrome_autofill_importer.h"
+#include "chrome/utility/importer/sumo/chrome_bookmarks_importer.h"
+#include "chrome/utility/importer/sumo/chrome_cookie_importer.h"
+#include "chrome/utility/importer/sumo/chrome_decryptor.h"
+#include "chrome/utility/importer/sumo/chrome_extensions_importer.h"
+#include "chrome/utility/importer/sumo/chrome_history_importer.h"
+#include "chrome/utility/importer/sumo/chrome_password_importer.h"
+#include "components/user_data_importer/common/importer_data_types.h"
+#include "ui/base/l10n/l10n_util.h"
+
+ChromeImporter::ChromeImporter() = default;
+
+ChromeImporter::~ChromeImporter() = default;
+
+void ChromeImporter::StartImport(
+    const user_data_importer::SourceProfile& source_profile,
+    uint16_t items,
+    ImporterBridge* bridge) {
+  bridge_ = bridge;
+  source_path_ = source_profile.source_path;
+  source_profile_name_ = source_profile.profile;
+  chrome_encryption_key_.clear();
+
+  bridge_->NotifyStarted();
+
+  if ((items & (user_data_importer::PASSWORDS | user_data_importer::COOKIES)) &&
+      !cancelled()) {
+    sumo_importer::KeyExtractionResult key_result;
+    chrome_encryption_key_ =
+        sumo_importer::ExtractChromeKey(source_path_, &key_result);
+    if (chrome_encryption_key_.empty()) {
+      LOG(WARNING) << "sumo: Failed to extract Chrome encryption key, "
+                   << "result: " << static_cast<int>(key_result);
+    }
+  }
+
+  if ((items & user_data_importer::HISTORY) && !cancelled()) {
+    bridge_->NotifyItemStarted(user_data_importer::HISTORY);
+    ImportHistory();
+    bridge_->NotifyItemEnded(user_data_importer::HISTORY);
+  }
+
+  if ((items & user_data_importer::FAVORITES) && !cancelled()) {
+    bridge_->NotifyItemStarted(user_data_importer::FAVORITES);
+    ImportBookmarks();
+    bridge_->NotifyItemEnded(user_data_importer::FAVORITES);
+  }
+
+  if ((items & user_data_importer::PASSWORDS) && !cancelled()) {
+    bridge_->NotifyItemStarted(user_data_importer::PASSWORDS);
+    ImportPasswords();
+    bridge_->NotifyItemEnded(user_data_importer::PASSWORDS);
+  }
+
+  if ((items & user_data_importer::COOKIES) && !cancelled()) {
+    bridge_->NotifyItemStarted(user_data_importer::COOKIES);
+    ImportCookies();
+    bridge_->NotifyItemEnded(user_data_importer::COOKIES);
+  }
+
+  if ((items & user_data_importer::AUTOFILL_FORM_DATA) && !cancelled()) {
+    bridge_->NotifyItemStarted(user_data_importer::AUTOFILL_FORM_DATA);
+    ImportAutofillFormData();
+    bridge_->NotifyItemEnded(user_data_importer::AUTOFILL_FORM_DATA);
+  }
+
+  if ((items & user_data_importer::EXTENSIONS) && !cancelled()) {
+    bridge_->NotifyItemStarted(user_data_importer::EXTENSIONS);
+    ImportExtensions();
+    bridge_->NotifyItemEnded(user_data_importer::EXTENSIONS);
+  }
+
+  bridge_->NotifyEnded();
+  chrome_encryption_key_.clear();
+}
+
+void ChromeImporter::ImportHistory() {
+  LOG(INFO) << "sumo: Starting history import";
+
+  std::vector<user_data_importer::ImporterURLRow> rows =
+      sumo_importer::ImportChromeHistory(source_path_);
+
+  if (rows.empty()) {
+    LOG(INFO) << "sumo: No history to import";
+    return;
+  }
+
+  LOG(INFO) << "sumo: Importing " << rows.size() << " history items";
+
+  if (!cancelled()) {
+    bridge_->SetHistoryItems(rows,
+                             user_data_importer::VISIT_SOURCE_CHROME_IMPORTED);
+  }
+
+  LOG(INFO) << "sumo: History import complete";
+}
+
+void ChromeImporter::ImportBookmarks() {
+  LOG(INFO) << "sumo: Starting bookmarks import";
+
+  sumo_importer::ChromeBookmarksResult result =
+      sumo_importer::ImportChromeBookmarks(source_path_);
+
+  if (!result.bookmarks.empty() && !cancelled()) {
+    LOG(INFO) << "sumo: Importing " << result.bookmarks.size()
+              << " bookmarks";
+    std::u16string folder_name =
+        l10n_util::GetStringUTF16(IDS_IMPORT_FROM_CHROME);
+    if (!source_profile_name_.empty()) {
+      folder_name += u" (";
+      folder_name += source_profile_name_;
+      folder_name += u")";
+    }
+    bridge_->AddBookmarks(result.bookmarks, folder_name);
+  } else {
+    LOG(INFO) << "sumo: No bookmarks to import";
+  }
+
+  if (!result.favicons.empty() && !cancelled()) {
+    LOG(INFO) << "sumo: Importing " << result.favicons.size()
+              << " favicons";
+    bridge_->SetFavicons(result.favicons);
+  }
+
+  LOG(INFO) << "sumo: Bookmarks import complete";
+}
+
+void ChromeImporter::ImportPasswords() {
+  LOG(INFO) << "sumo: Starting password import";
+
+  std::vector<user_data_importer::ImportedPasswordForm> passwords =
+      sumo_importer::ImportChromePasswords(source_path_,
+                                                chrome_encryption_key_);
+
+  if (passwords.empty()) {
+    LOG(INFO) << "sumo: No passwords to import";
+    return;
+  }
+
+  LOG(INFO) << "sumo: Importing " << passwords.size() << " passwords";
+
+  for (const auto& password : passwords) {
+    if (cancelled()) {
+      break;
+    }
+    bridge_->SetPasswordForm(password);
+  }
+
+  LOG(INFO) << "sumo: Password import complete";
+}
+
+void ChromeImporter::ImportCookies() {
+  LOG(INFO) << "sumo: Starting cookie import";
+
+  std::vector<sumo_importer::ImportedCookieEntry> cookies =
+      sumo_importer::ImportChromeCookies(source_path_,
+                                              chrome_encryption_key_);
+
+  if (cookies.empty()) {
+    LOG(INFO) << "sumo: No cookies to import";
+    return;
+  }
+
+  LOG(INFO) << "sumo: Importing " << cookies.size() << " cookies";
+
+  for (const auto& cookie : cookies) {
+    if (cancelled()) {
+      break;
+    }
+    bridge_->SetCookie(cookie);
+  }
+
+  LOG(INFO) << "sumo: Cookie import complete";
+}
+
+void ChromeImporter::ImportAutofillFormData() {
+  LOG(INFO) << "sumo: Starting autofill import";
+
+  std::vector<ImporterAutofillFormDataEntry> entries =
+      sumo_importer::ImportChromeAutofill(source_path_);
+
+  if (entries.empty()) {
+    LOG(INFO) << "sumo: No autofill entries to import";
+    return;
+  }
+
+  LOG(INFO) << "sumo: Importing " << entries.size()
+            << " autofill entries";
+
+  if (!cancelled()) {
+    bridge_->SetAutofillFormData(entries);
+  }
+
+  LOG(INFO) << "sumo: Autofill import complete";
+}
+
+void ChromeImporter::ImportExtensions() {
+  LOG(INFO) << "sumo: Starting extensions import";
+
+  std::vector<std::string> extension_ids =
+      sumo_importer::ImportChromeExtensions(source_path_);
+
+  if (extension_ids.empty()) {
+    LOG(INFO) << "sumo: No extensions to import";
+    return;
+  }
+
+  LOG(INFO) << "sumo: Importing " << extension_ids.size()
+            << " extensions";
+
+  if (!cancelled()) {
+    bridge_->SetExtensions(extension_ids);
+  }
+
+  LOG(INFO) << "sumo: Extensions import complete";
+}
