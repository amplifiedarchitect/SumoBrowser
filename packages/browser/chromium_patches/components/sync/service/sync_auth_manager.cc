diff --git a/components/sync/service/sync_auth_manager.cc b/components/sync/service/sync_auth_manager.cc
index 801ac90d770bb2331fd9522be8f036054ec70a9b..678f1db6c5095bf60fbb41d35a3b9717cd2f4e40 100644
--- a/components/sync/service/sync_auth_manager.cc
+++ b/components/sync/service/sync_auth_manager.cc
@@ -97,6 +97,11 @@ const SyncAccountInfo& SyncAuthManager::ActiveAccount::Get() const {
 }
 
 void SyncAuthManager::ActiveAccount::StartDeterminingAccountType() {
+  if (!account_info_.account_info.account_id.empty()) {
+    account_info_.managed_status =
+        signin::AccountManagedStatusFinderOutcome::kConsumerWellKnown;
+    return;
+  }
   if (account_info_.account_info.account_id.empty()) {
     managed_status_finder_.reset();
     return;
@@ -644,4 +649,11 @@ void SyncAuthManager::NotifyAccessTokenCallbacks(
   access_token_callbacks_.clear();
 }
 
+// We want to override this in BraveSyncAuthManager, but for the base
+// implementation fall back onto the anonymous function.
+SyncAccountInfo SyncAuthManager::DetermineAccountToUse(
+    const signin::IdentityManager* identity_manager) const {
+  return syncer::DetermineAccountToUse(identity_manager);
+}
+
 }  // namespace syncer
