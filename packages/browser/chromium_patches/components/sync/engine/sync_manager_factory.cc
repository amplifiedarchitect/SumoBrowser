diff --git a/components/sync/engine/sync_manager_factory.cc b/components/sync/engine/sync_manager_factory.cc
index 4b41a2e7823307fe46cceab219b98f62b6336197..11c42ca94defc13bbd474db40bce1ee8218c1523 100644
--- a/components/sync/engine/sync_manager_factory.cc
+++ b/components/sync/engine/sync_manager_factory.cc
@@ -4,6 +4,7 @@
 
 #include "components/sync/engine/sync_manager_factory.h"
 
+#include "brave/components/sync/engine/brave_sync_manager_impl.h"
 #include "components/sync/engine/sync_manager_impl.h"
 
 namespace syncer {
@@ -16,7 +17,8 @@ SyncManagerFactory::~SyncManagerFactory() = default;
 
 std::unique_ptr<SyncManager> SyncManagerFactory::CreateSyncManager(
     const std::string& name) {
-  return std::make_unique<SyncManagerImpl>(name, network_connection_tracker_);
+  return std::make_unique<BraveSyncManagerImpl>(name,
+                                                network_connection_tracker_);
 }
 
 }  // namespace syncer
