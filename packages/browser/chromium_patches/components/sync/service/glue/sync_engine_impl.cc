diff --git a/components/sync/service/glue/sync_engine_impl.cc b/components/sync/service/glue/sync_engine_impl.cc
index a175ef60c6ba120bbdb3b55517137db7f0f7ea87..de6d20f149e68196b3234ed961311a1464a5c562 100644
--- a/components/sync/service/glue/sync_engine_impl.cc
+++ b/components/sync/service/glue/sync_engine_impl.cc
@@ -9,6 +9,7 @@
 #include <vector>
 
 #include "base/base64.h"
+#include "base/check.h"
 #include "base/check_op.h"
 #include "base/command_line.h"
 #include "base/feature_list.h"
@@ -771,4 +772,13 @@ void SyncEngineImpl::OnInitialInvalidationConnectionDrained() {
   host_->OnInvalidationStatusChanged();
 }
 
+void SyncEngineImpl::PermanentlyDeleteAccount(
+    base::OnceCallback<void(const SyncProtocolError&)> callback) {
+  DCHECK(backend_);
+  sync_task_runner_->PostTask(
+      FROM_HERE,
+      base::BindOnce(&SyncEngineBackend::PermanentlyDeleteAccount, backend_,
+                     base::BindPostTaskToCurrentDefault(std::move(callback))));
+}
+
 }  // namespace syncer
