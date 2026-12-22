diff --git a/components/sync/service/glue/sync_engine_backend.cc b/components/sync/service/glue/sync_engine_backend.cc
index 776877b0feb3bd6ab512150184a8b1fb84468c45..568c5e0b5d89503e93867fb35250e2b15b018610 100644
--- a/components/sync/service/glue/sync_engine_backend.cc
+++ b/components/sync/service/glue/sync_engine_backend.cc
@@ -37,6 +37,7 @@
 #include "components/sync/engine/shutdown_reason.h"
 #include "components/sync/engine/sync_manager.h"
 #include "components/sync/engine/sync_manager_factory.h"
+#include "components/sync/engine/sync_protocol_error.h"
 #include "components/sync/model/forwarding_data_type_controller_delegate.h"
 #include "components/sync/nigori/nigori_data_type_processor.h"
 #include "components/sync/nigori/nigori_storage_impl.h"
@@ -672,4 +673,10 @@ void SyncEngineBackend::FetchAccessToken(
              std::move(reply_callback));
 }
 
+void SyncEngineBackend::PermanentlyDeleteAccount(
+    base::OnceCallback<void(const SyncProtocolError&)> callback) {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+  sync_manager_->PermanentlyDeleteAccount(std::move(callback));
+}
+
 }  // namespace syncer
