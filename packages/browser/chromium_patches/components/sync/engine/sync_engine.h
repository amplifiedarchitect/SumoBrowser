diff --git a/components/sync/engine/sync_engine.h b/components/sync/engine/sync_engine.h
index 3ea20fc58e6a51b0a5329c4f78a9a013c59b1bec..c669a18f568905bf62f2383a6505c5c8fc83726c 100644
--- a/components/sync/engine/sync_engine.h
+++ b/components/sync/engine/sync_engine.h
@@ -22,6 +22,7 @@
 #include "components/sync/engine/sync_credentials.h"
 #include "components/sync/engine/sync_encryption_handler.h"
 #include "components/sync/engine/sync_manager_factory.h"
+#include "components/sync/engine/sync_protocol_error.h"
 
 namespace os_crypt_async {
 class Encryptor;
@@ -173,6 +174,8 @@ class SyncEngine : public DataTypeConfigurer {
   virtual void RequestBufferedProtocolEventsAndEnableForwarding() = 0;
 
   // Disables protocol event forwarding.
+  virtual void PermanentlyDeleteAccount(
+      base::OnceCallback<void(const SyncProtocolError&)> callback) {}
   virtual void DisableProtocolEventForwarding() = 0;
 
   // Notify the syncer that the cookie jar has changed.
