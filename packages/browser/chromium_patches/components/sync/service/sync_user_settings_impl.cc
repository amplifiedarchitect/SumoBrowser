diff --git a/components/sync/service/sync_user_settings_impl.cc b/components/sync/service/sync_user_settings_impl.cc
index 9751d6122d107d61cd1b94bb2e35765688e751aa..c629a52c123b076341555ca3982551d837d8720c 100644
--- a/components/sync/service/sync_user_settings_impl.cc
+++ b/components/sync/service/sync_user_settings_impl.cc
@@ -16,6 +16,7 @@
 #include "components/signin/public/base/signin_switches.h"
 #include "components/signin/public/identity_manager/account_info.h"
 #include "components/sync/base/custom_passphrase_bootstrap_token.h"
+#include "components/sync/base/data_type.h"
 #include "components/sync/base/passphrase_enums.h"
 #include "components/sync/base/user_selectable_type.h"
 #include "components/sync/model/crypto/nigori.h"
@@ -24,6 +25,18 @@
 #include "components/version_info/version_info.h"
 #include "google_apis/gaia/gaia_id.h"
 
+namespace syncer {
+namespace {
+
+void BraveAdjustPreferredDataTypes(DataTypeSet* types, bool is_local_sync) {
+  // Unconditional Brave exclusions.
+  types->Remove(AUTOFILL_VALUABLE);
+  types->Remove(AUTOFILL_VALUABLE_METADATA);
+}
+
+}  // namespace
+}  // namespace syncer
+
 namespace syncer {
 
 namespace {
@@ -404,6 +417,7 @@ DataTypeSet SyncUserSettingsImpl::GetPreferredDataTypes() const {
   if (prefs_->IsLocalSyncEnabled()) {
     types.RetainAll(LocalSyncSupportedTypes());
   }
+  BraveAdjustPreferredDataTypes(&types, prefs_->IsLocalSyncEnabled());
   return types;
 }
 
