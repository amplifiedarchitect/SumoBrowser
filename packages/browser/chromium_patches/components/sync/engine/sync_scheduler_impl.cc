diff --git a/components/sync/engine/sync_scheduler_impl.cc b/components/sync/engine/sync_scheduler_impl.cc
index 8ab81c104843eefc678a5c067f193e1ba5f5181e..343d7e1aa2f0cf4089158d1f6f4d583a7ea28816 100644
--- a/components/sync/engine/sync_scheduler_impl.cc
+++ b/components/sync/engine/sync_scheduler_impl.cc
@@ -9,6 +9,8 @@
 
 #include "base/feature_list.h"
 #include "base/functional/bind.h"
+#include "base/functional/callback.h"
+#include "base/functional/callback_forward.h"
 #include "base/location.h"
 #include "base/logging.h"
 #include "base/metrics/histogram_functions.h"
@@ -17,6 +19,7 @@
 #include "base/rand_util.h"
 #include "base/task/sequenced_task_runner.h"
 #include "base/threading/platform_thread.h"
+#include "brave/components/sync/engine/brave_sync_server_commands.h"
 #include "components/sync/base/data_type.h"
 #include "components/sync/base/features.h"
 #include "components/sync/engine/backoff_delay_provider.h"
@@ -483,6 +486,7 @@ void SyncSchedulerImpl::HandleFailure(
     SDVLOG(2) << "Sync cycle failed.  Will back off for "
               << wait_interval_->length.InMilliseconds() << "ms.";
   }
+  HandleBraveConfigurationFailure(model_neutral_state);
 }
 
 void SyncSchedulerImpl::DoPollSyncCycleJob(
@@ -927,4 +931,34 @@ bool SyncSchedulerImpl::IsEarlierThanCurrentPendingJob(
 
 #undef SDVLOG
 
+void SyncSchedulerImpl::HandleBraveConfigurationFailure(
+    const ModelNeutralState& model_neutral_state) {
+  if (model_neutral_state.last_server_error_message ==
+      kNigoriFolderNotReadyError) {
+    VLOG(1) << "Got nigori root folder error from sync server. Override wait "
+               "interval to 3 sec";
+    wait_interval_.emplace(WaitInterval::BlockingMode::kThrottled,
+                           base::Seconds(3));
+  }
+}
+
+void SyncSchedulerImpl::SchedulePermanentlyDeleteAccount(
+    base::OnceCallback<void(const SyncProtocolError&)> callback) {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+
+  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
+      FROM_HERE,
+      base::BindOnce(&SyncSchedulerImpl::PermanentlyDeleteAccountImpl,
+                     weak_ptr_factory_.GetWeakPtr(), std::move(callback)));
+}
+
+void SyncSchedulerImpl::PermanentlyDeleteAccountImpl(
+    base::OnceCallback<void(const SyncProtocolError&)> callback) {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+
+  SyncCycle cycle(cycle_context_, this, signin::AccessTokenInfo());
+  BraveSyncServerCommands::PermanentlyDeleteAccount(&cycle,
+                                                    std::move(callback));
+}
+
 }  // namespace syncer
