diff --git a/components/sync/service/sync_internals_util.cc b/components/sync/service/sync_internals_util.cc
index ac51f5e99f8175a0d076b5e990513de08948e04a..2540582aa99f6b603d83a326b68296f216d42d18 100644
--- a/components/sync/service/sync_internals_util.cc
+++ b/components/sync/service/sync_internals_util.cc
@@ -8,13 +8,15 @@
 #include <utility>
 #include <vector>
 
+#include "base/check_op.h"
 #include "base/i18n/time_formatting.h"
 #include "base/notreached.h"
 #include "base/strings/strcat.h"
-#include "base/strings/string_util.h"
 #include "base/strings/string_number_conversions.h"
+#include "base/strings/string_util.h"
 #include "base/strings/stringprintf.h"
 #include "base/strings/utf_string_conversions.h"
+#include "brave/components/sync/service/brave_sync_service_impl.h"
 #include "build/build_config.h"
 #include "components/sync/base/features.h"
 #include "components/sync/base/time.h"
@@ -356,7 +358,7 @@ std::string TransportStateStringToDebugString(
 // its contents.  Most of the message consists of simple fields in
 // chrome://sync-internals which are grouped into sections and populated with
 // the help of the SyncStat classes defined above.
-base::DictValue ConstructAboutInformation(
+base::DictValue ConstructAboutInformation_ChromiumImpl(
     IncludeSensitiveData include_sensitive_data,
     SyncService* service,
     const std::string& channel) {
@@ -730,4 +732,53 @@ base::DictValue ConstructAboutInformation(
   return about_info;
 }
 
+base::DictValue ConstructAboutInformation(
+    IncludeSensitiveData include_sensitive_data,
+    SyncService* service,
+    const std::string& channel) {
+  using GetSeedStatusEnum = BraveSyncServiceImpl::GetSeedStatusEnum;
+  auto about_info = ConstructAboutInformation_ChromiumImpl(
+      include_sensitive_data, service, channel);
+
+  Section section_brave_sync("Sumo Sync", /*is_sensitive=*/false);
+
+  base::ListValue* details = about_info.FindList(kDetailsKey);
+  DCHECK_NE(details, nullptr);
+
+  BraveSyncServiceImpl* brave_sync_service =
+      static_cast<BraveSyncServiceImpl*>(service);
+  auto seed = brave_sync_service->GetSeed();
+  // If the passphrase has been set, either we can see it or we failed to
+  // decrypt it
+  bool is_passphrase_set_val;
+  if (seed.has_value()) {
+    is_passphrase_set_val = !seed.value().empty();
+  } else {
+    is_passphrase_set_val = seed.error() == GetSeedStatusEnum::kDecryptFailed;
+  }
+
+  Stat<bool>* is_passphrase_set =
+      section_brave_sync.AddBoolStat("Passphrase is set");
+  is_passphrase_set->Set(is_passphrase_set_val);
+  // OSCrypt behavior varies depending on OS. It is possible that
+  // OSCrypt::IsEncryptionAvailable reports false, but OSCrypt::DecryptString
+  // succeeds. So put the additional field with actual decryption result.
+  if (!seed.has_value() && seed.error() == GetSeedStatusEnum::kDecryptFailed) {
+    Stat<bool>* failed_to_decrypt_passphrase =
+        section_brave_sync.AddBoolStat("Passphrase decryption failed");
+    failed_to_decrypt_passphrase->Set(true);
+  }
+
+  Stat<bool>* is_os_encryption_available =
+      section_brave_sync.AddBoolStat("OS encryption available");
+  is_os_encryption_available->Set(brave_sync_service->IsEncryptionAvailable());
+
+  Stat<std::string>* leave_chain_details =
+      section_brave_sync.AddStringStat("Leave chain details");
+  leave_chain_details->Set(brave_sync_service->prefs().GetLeaveChainDetails());
+
+  details->Append(section_brave_sync.ToValue());
+  return about_info;
+}
+
 }  // namespace syncer::sync_ui_util
