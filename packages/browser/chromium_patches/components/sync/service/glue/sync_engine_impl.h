diff --git a/components/sync/service/glue/sync_engine_impl.h b/components/sync/service/glue/sync_engine_impl.h
index c72a774ca38d52b1193faa7e5acf12af37e7bccd..a4f47bde457c29f6361612d90a0435626f8fa69e 100644
--- a/components/sync/service/glue/sync_engine_impl.h
+++ b/components/sync/service/glue/sync_engine_impl.h
@@ -21,6 +21,7 @@
 #include "components/sync/engine/data_type_configurer.h"
 #include "components/sync/engine/sync_credentials.h"
 #include "components/sync/engine/sync_engine.h"
+#include "components/sync/engine/sync_protocol_error.h"
 #include "components/sync/engine/sync_status.h"
 #include "components/sync/invalidations/fcm_registration_token_observer.h"
 #include "components/sync/invalidations/invalidations_listener.h"
@@ -97,6 +98,8 @@ class SyncEngineImpl : public SyncEngine,
   void GetThrottledDataTypesForTest(
       base::OnceCallback<void(DataTypeSet)> cb) const override;
   void RequestBufferedProtocolEventsAndEnableForwarding() override;
+  void PermanentlyDeleteAccount(
+      base::OnceCallback<void(const SyncProtocolError&)> callback) override;
   void DisableProtocolEventForwarding() override;
   void OnCookieJarChanged(bool account_mismatch,
                           base::OnceClosure callback) override;
