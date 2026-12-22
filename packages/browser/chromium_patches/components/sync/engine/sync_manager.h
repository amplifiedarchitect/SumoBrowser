diff --git a/components/sync/engine/sync_manager.h b/components/sync/engine/sync_manager.h
index 80be41b668d8109f797bdf3bb20c16a73ab8df00..55162fb781d7441cb004f2150894a98f658737af 100644
--- a/components/sync/engine/sync_manager.h
+++ b/components/sync/engine/sync_manager.h
@@ -11,6 +11,7 @@
 #include <string>
 #include <vector>
 
+#include "base/functional/callback_forward.h"
 #include "base/memory/raw_ptr.h"
 #include "base/observer_list_types.h"
 #include "base/task/task_runner.h"
@@ -164,6 +165,8 @@ class SyncManager {
   // potentially dereference garbage.
   virtual void RemoveObserver(Observer* observer) = 0;
 
+  virtual void PermanentlyDeleteAccount(
+      base::OnceCallback<void(const SyncProtocolError&)> callback) {}
   virtual void ShutdownOnSyncThread() = 0;
 
   // Returns non-owning pointer to DataTypeConnector. In contrast with
