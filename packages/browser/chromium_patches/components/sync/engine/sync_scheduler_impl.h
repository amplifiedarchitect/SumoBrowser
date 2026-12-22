diff --git a/components/sync/engine/sync_scheduler_impl.h b/components/sync/engine/sync_scheduler_impl.h
index 68d65e3b1e0a930ab0c8bb7b68417160e5afe9b9..ec03e736d705832a8355c17958d77a5ddb26060a 100644
--- a/components/sync/engine/sync_scheduler_impl.h
+++ b/components/sync/engine/sync_scheduler_impl.h
@@ -25,11 +25,19 @@
 #include "components/sync/engine/cycle/sync_cycle_context.h"
 #include "components/sync/engine/net/server_connection_manager.h"
 #include "components/sync/engine/polling_constants.h"
+#include "components/sync/engine/sync_protocol_error.h"
 #include "components/sync/engine/sync_scheduler.h"
 #include "components/sync/engine/syncer.h"
 
 namespace syncer {
 
+inline constexpr char kNigoriFolderNotReadyError[] =
+    "nigori root folder entity is not ready yet";
+
+}  // namespace syncer
+
+namespace syncer {
+
 class BackoffDelayProvider;
 struct ModelNeutralState;
 
@@ -140,6 +148,12 @@ class SyncSchedulerImpl : public SyncScheduler {
   void HandleFailure(const ModelNeutralState& model_neutral_state);
 
   // Invoke the Syncer to perform a poll job.
+  void HandleBraveConfigurationFailure(
+      const ModelNeutralState& model_neutral_state);
+  void SchedulePermanentlyDeleteAccount(
+      base::OnceCallback<void(const SyncProtocolError&)> callback) override;
+  void PermanentlyDeleteAccountImpl(
+      base::OnceCallback<void(const SyncProtocolError&)> callback);
   void DoPollSyncCycleJob(signin::AccessTokenInfo access_token_info);
 
   // Helper function to calculate poll interval.
