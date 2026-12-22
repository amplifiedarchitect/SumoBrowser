diff --git a/components/sync/service/sync_service_impl.h b/components/sync/service/sync_service_impl.h
index 6dceb3b320a2e37f06c15bb73f21ad2d533b1cf3..f86765d55e9b72803c0162ce2e990bf10c379c95 100644
--- a/components/sync/service/sync_service_impl.h
+++ b/components/sync/service/sync_service_impl.h
@@ -12,6 +12,7 @@
 #include <vector>
 
 #include "base/functional/callback.h"
+#include "base/gtest_prod_util.h"
 #include "base/location.h"
 #include "base/memory/raw_ptr.h"
 #include "base/memory/scoped_refptr.h"
@@ -104,6 +105,10 @@ class SyncServiceImpl : public SyncService,
     std::string debug_identifier;
     raw_ptr<os_crypt_async::OSCryptAsync> os_crypt_async = nullptr;
     base::TimeDelta account_managed_status_finder_timeout = base::Seconds(5);
+    // Sumo: the sync server's URL, asked each time the engine starts
+    // (sumo-link's local sync listener, whose port can change while this
+    // profile is open). An invalid URL keeps the compiled-in one.
+    base::RepeatingCallback<GURL()> sumo_sync_service_url;
   };
 
   explicit SyncServiceImpl(InitParams init_params);
@@ -116,7 +121,12 @@ class SyncServiceImpl : public SyncService,
   // Initializes the object. This must be called at most once, and immediately
   // after an object of this class is constructed. `controllers` determines all
   // supported types and their controllers.
-  void Initialize(DataTypeController::TypeVector controllers);
+  virtual void Initialize(DataTypeController::TypeVector controllers);
+
+  // Sumo: sumo-link's sync address changed (the Link was turned on, or its
+  // port moved): restart the engine so it reads the new one. Nothing happens
+  // if the address is the one in use.
+  void OnSumoSyncUrlChanged();
 
   // SyncService implementation
 #if BUILDFLAG(IS_ANDROID)
@@ -126,6 +136,7 @@ class SyncServiceImpl : public SyncService,
   const SyncUserSettings* GetUserSettings() const override;
   DisableReasonSet GetDisableReasons() const override;
   TransportState GetTransportState() const override;
+  UserActionableError GetUserActionableError_ChromiumImpl() const;
   UserActionableError GetUserActionableError() const override;
   bool IsLocalSyncEnabled() const override;
   CoreAccountInfo GetAccountInfo() const override;
@@ -313,6 +324,22 @@ class SyncServiceImpl : public SyncService,
   size_t GetQueuedLocalDataMigrationItemCountForTest() const;
 
  private:
+ private:
+  friend class BraveSyncServiceImpl;
+  friend class BraveSyncServiceImplTest;
+  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest, OnSelfDeviceInfoDeleted);
+  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest, PermanentlyDeleteAccount);
+  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest,
+                           OnAccountDeleted_FailureAndRetry);
+  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest, JoinDeletedChain);
+  FRIEND_TEST_ALL_PREFIXES(BraveSyncServiceImplTest,
+                           ForcedSetDecryptionPassphrase);
+  FRIEND_TEST_ALL_PREFIXES(
+      BraveSyncServiceImplTest,
+      StopAndClearWithNotSignedInDoNotWipePrefsWhenIsInitializing);
+  FRIEND_TEST_ALL_PREFIXES(
+      BraveSyncServiceImplTest,
+      StopAndClearWithoutNotSignedInDoesWipePrefsWhenIsInitializing);
   enum UnrecoverableErrorReason {
     ERROR_REASON_ENGINE_INIT_FAILURE,
     ERROR_REASON_ACTIONABLE_ERROR,
@@ -344,7 +371,7 @@ class SyncServiceImpl : public SyncService,
   static bool ShouldClearTransportDataForAccount(
       ResetEngineReason reset_reason);
 
-  void StopAndClear(ResetEngineReason reset_engine_reason);
+  virtual void StopAndClear(ResetEngineReason reset_engine_reason);
 
   bool IsEngineAllowedToRun() const;
 
@@ -364,7 +391,8 @@ class SyncServiceImpl : public SyncService,
   // the shutdown, and dictates if sync metadata should be kept or not.
   // If the engine is still allowed to run (per IsEngineAllowedToRun()), it will
   // soon start up again (possibly in transport-only mode).
-  std::unique_ptr<SyncEngine> ResetEngine(ResetEngineReason reset_reason);
+  virtual std::unique_ptr<SyncEngine> ResetEngine(
+      ResetEngineReason reset_reason);
 
   // Helper for OnUnrecoverableError.
   void OnUnrecoverableErrorImpl(const base::Location& from_here,
@@ -479,7 +507,8 @@ class SyncServiceImpl : public SyncService,
   const std::string debug_identifier_;
 
   // This specifies where to find the sync server.
-  const GURL sync_service_url_;
+  GURL sync_service_url_;
+  const base::RepeatingCallback<GURL()> sumo_sync_service_url_;
 
   // A utility object containing logic and state relating to encryption.
   SyncServiceCrypto crypto_;
