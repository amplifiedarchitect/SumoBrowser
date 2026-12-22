diff --git a/components/sync/service/glue/sync_engine_backend.h b/components/sync/service/glue/sync_engine_backend.h
index b558573276101a655f5aa3a42917c5a2fad171c8..459e72489df953e51f82501e946e59d0d4d32a9b 100644
--- a/components/sync/service/glue/sync_engine_backend.h
+++ b/components/sync/service/glue/sync_engine_backend.h
@@ -26,6 +26,10 @@
 #include "components/sync/engine/sync_manager.h"
 #include "google_apis/gaia/gaia_id.h"
 
+namespace syncer {
+struct SyncProtocolError;
+}  // namespace syncer
+
 namespace syncer {
 
 class CustomPassphraseBootstrapToken;
@@ -170,6 +174,8 @@ class SyncEngineBackend : public base::RefCountedThreadSafe<SyncEngineBackend>,
       base::OnceCallback<void(DataTypeSet, DataTypeSet)> ready_task);
 
   void SendBufferedProtocolEventsAndEnableForwarding();
+  void PermanentlyDeleteAccount(
+      base::OnceCallback<void(const SyncProtocolError&)> callback);
   void DisableProtocolEventForwarding();
 
   // Notify the syncer that the cookie jar has changed.
