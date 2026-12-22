diff --git a/components/sync/service/sync_service_impl.cc b/components/sync/service/sync_service_impl.cc
index 4db1910e955e9223ee739151a22d1300e6eac716..6765999af151360b1d0f578ca495b819cf48a070 100644
--- a/components/sync/service/sync_service_impl.cc
+++ b/components/sync/service/sync_service_impl.cc
@@ -25,6 +25,8 @@
 #include "base/task/sequenced_task_runner.h"
 #include "base/time/time.h"
 #include "base/trace_event/trace_event.h"
+#include "brave/components/sync/service/brave_sync_auth_manager.h"
+#include "brave/components/sync/service/brave_sync_stopped_reporter.h"
 #include "build/build_config.h"
 #include "components/os_crypt/async/browser/os_crypt_async.h"
 #include "components/os_crypt/async/common/encryptor.h"
@@ -75,6 +77,17 @@
 #include "google_apis/gaia/google_service_auth_error.h"
 #include "services/network/public/cpp/shared_url_loader_factory.h"
 
+namespace syncer {
+
+// Sumo, as Brave: no sync error on the profile avatar button (the sync chain
+// has no Google account to fix).
+SyncService::UserActionableError SyncServiceImpl::GetUserActionableError()
+    const {
+  return SyncService::UserActionableError::kNone;
+}
+
+}  // namespace syncer
+
 #if BUILDFLAG(IS_ANDROID)
 #include "base/android/device_info.h"
 #include "base/android/jni_android.h"
@@ -230,7 +243,7 @@ SyncServiceImpl::SyncServiceImpl(InitParams init_params)
       identity_manager_(sync_prefs_.IsLocalSyncEnabled()
                             ? nullptr
                             : sync_client_->GetIdentityManager()),
-      auth_manager_(std::make_unique<SyncAuthManager>(
+      auth_manager_(std::make_unique<BraveSyncAuthManager>(
           identity_manager_,
           /*delegate=*/this,
           init_params.account_managed_status_finder_timeout)),
@@ -238,6 +251,7 @@ SyncServiceImpl::SyncServiceImpl(InitParams init_params)
       debug_identifier_(std::move(init_params.debug_identifier)),
       sync_service_url_(
           GetSyncServiceURL(*base::CommandLine::ForCurrentProcess(), channel_)),
+      sumo_sync_service_url_(std::move(init_params.sumo_sync_service_url)),
       crypto_(this, sync_client_->GetTrustedVaultClient()),
       url_loader_factory_(std::move(init_params.url_loader_factory)),
       network_connection_tracker_(
@@ -251,7 +265,7 @@ SyncServiceImpl::SyncServiceImpl(InitParams init_params)
   // shouldn't be instantiated.
   DCHECK(IsSyncAllowedByFlag());
 
-  sync_stopped_reporter_ = std::make_unique<SyncStoppedReporter>(
+  sync_stopped_reporter_ = std::make_unique<BraveSyncStoppedReporter>(
       sync_service_url_, MakeUserAgentForSync(channel_), url_loader_factory_);
 
   if (identity_manager_) {
@@ -627,6 +641,12 @@ void SyncServiceImpl::TryStartImpl(
             EngineSwitchesFromCommandLine(),
             sync_client_->GetLocalSyncBackendFolder());
   } else {
+    // Sumo: sumo-link's sync listener as it is now.
+    if (sumo_sync_service_url_) {
+      if (GURL url = sumo_sync_service_url_.Run(); url.is_valid()) {
+        sync_service_url_ = url;
+      }
+    }
     params.engine_components_factory =
         EngineComponentsFactoryImpl::CreateForServerSync(
             EngineSwitchesFromCommandLine(), sync_service_url_,
@@ -894,8 +914,8 @@ SyncService::TransportState SyncServiceImpl::GetTransportState() const {
   return TransportState::ACTIVE;
 }
 
-SyncService::UserActionableError SyncServiceImpl::GetUserActionableError()
-    const {
+SyncService::UserActionableError
+SyncServiceImpl::GetUserActionableError_ChromiumImpl() const {
 #if !BUILDFLAG(IS_IOS) && !BUILDFLAG(IS_ANDROID)
   if (HasSyncConsent()) {
     if (!GetUserSettings()->IsInitialSyncFeatureSetupComplete()) {
@@ -979,7 +999,7 @@ void SyncServiceImpl::NotifyObservers() {
   }
   CHECK(observers_);
   SyncService::UserActionableError user_actionable_error =
-      GetUserActionableError();
+      GetUserActionableError_ChromiumImpl();
   // Exclude kNone bucket as it doesn't provide any useful information. The
   // metric is recorded at most once per browser / profile session.
   if (user_actionable_error != UserActionableError::kNone &&
@@ -1661,6 +1681,22 @@ void SyncServiceImpl::TriggerRefresh(TriggerRefreshSource source,
   }
 }
 
+void SyncServiceImpl::OnSumoSyncUrlChanged() {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+  if (!sumo_sync_service_url_) {
+    return;
+  }
+  const GURL url = sumo_sync_service_url_.Run();
+  if (!url.is_valid() || url == sync_service_url_) {
+    return;
+  }
+  if (engine_) {
+    // Keeps the data, as a credentials change does.
+    ResetEngine(ResetEngineReason::kCredentialsChanged);
+  }
+  TryStart();
+}
+
 bool SyncServiceImpl::IsSignedIn() const {
   // Sync is logged in if there is a non-empty account id.
   return !GetAccountInfo().account_id.empty();
