diff --git a/components/sync/engine/sync_manager_impl.h b/components/sync/engine/sync_manager_impl.h
index 9d48e7b7fc401ea6c784ecd0578caacd822a2549..f97ef858e85b30c857bebfac400b9ee17eb51dc4 100644
--- a/components/sync/engine/sync_manager_impl.h
+++ b/components/sync/engine/sync_manager_impl.h
@@ -72,6 +72,7 @@ class SyncManagerImpl
       std::unique_ptr<SyncInvalidation> invalidation) override;
   void AddObserver(SyncManager::Observer* observer) override;
   void RemoveObserver(SyncManager::Observer* observer) override;
+  friend class BraveSyncManagerImpl;
   void ShutdownOnSyncThread() override;
   DataTypeConnector* GetDataTypeConnector() override;
   std::unique_ptr<DataTypeConnector> GetDataTypeConnectorProxy() override;
