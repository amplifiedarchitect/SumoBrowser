diff --git a/components/sync_device_info/device_info_sync_bridge.cc b/components/sync_device_info/device_info_sync_bridge.cc
index 4b675b6c38920d48a38e7a013b923b78b40d30c3..f8de8335b20b7c987aae9578b8228a9726128873 100644
--- a/components/sync_device_info/device_info_sync_bridge.cc
+++ b/components/sync_device_info/device_info_sync_bridge.cc
@@ -29,6 +29,7 @@
 #include "base/trace_event/trace_event.h"
 #include "build/build_config.h"
 #include "components/sync/base/data_type.h"
+#include "components/sync/base/deletion_origin.h"
 #include "components/sync/base/sync_util.h"
 #include "components/sync/base/time.h"
 #include "components/sync/engine/commit_and_get_updates_types.h"
@@ -47,6 +48,28 @@
 #include "third_party/abseil-cpp/absl/container/flat_hash_map.h"
 #include "third_party/abseil-cpp/absl/container/flat_hash_set.h"
 
+namespace syncer {
+namespace {
+
+// Our specifics support for SelfDeleteSupport.
+SelfDeleteSupport SpecificsToSelfDeleteSupport(
+    const sync_pb::DeviceInfoSpecifics& specifics) {
+  if (specifics.has_brave_fields() &&
+      specifics.brave_fields().has_is_self_delete_supported() &&
+      specifics.brave_fields().is_self_delete_supported()) {
+    return SelfDeleteSupport::kSupported;
+  }
+  return SelfDeleteSupport::kNotSupported;
+}
+
+// Forward declared so upstream's caller of `MakeLocalDeviceSpecifics` resolves
+// to our wrapper rather than to the renamed `_ChromiumImpl`
+std::unique_ptr<sync_pb::DeviceInfoSpecifics> MakeLocalDeviceSpecifics(
+    const DeviceInfo& info);
+
+}  // namespace
+}  // namespace syncer
+
 namespace syncer {
 
 using base::Time;
@@ -279,7 +302,8 @@ DeviceInfo SpecificsToModel(const DeviceInfoSpecifics& specifics) {
       SpecificsToGlicExperimentalTriggeringCapabilities(specifics),
       android_os_build_fingerprint_prefix,
       SpecificsToPersonalContextInfo(specifics),
-      SpecificsToBrowserActuatorInfo(specifics));
+      SpecificsToBrowserActuatorInfo(specifics),
+      SpecificsToSelfDeleteSupport(specifics));
 }
 
 // Allocate a EntityData and copies |specifics| into it.
@@ -305,7 +329,7 @@ sync_pb::PhoneAsASecurityKeySpecificFields PhoneAsASecurityKeyInfoToProto(
 }
 
 // Converts a local DeviceInfo into a freshly allocated DeviceInfoSpecifics.
-std::unique_ptr<DeviceInfoSpecifics> MakeLocalDeviceSpecifics(
+std::unique_ptr<DeviceInfoSpecifics> MakeLocalDeviceSpecifics_ChromiumImpl(
     const DeviceInfo& info) {
   auto specifics = std::make_unique<DeviceInfoSpecifics>();
   specifics->set_cache_guid(info.guid());
@@ -567,6 +591,18 @@ LocalDeviceInfoProvider* DeviceInfoSyncBridge::GetLocalDeviceInfoProvider() {
 }
 
 void DeviceInfoSyncBridge::RefreshLocalDeviceInfoIfNeeded() {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+  // After initiating leave the sync chain `DeleteSpecifics` cleans
+  // `all_data_` map.
+  // It is possible that user close sync settings page or change the data type
+  // before the confirmation `DeviceInfoSyncBridge::OnDeviceInfoDeleted()`
+  // comes - this leaded to access to the invalid iterator and crash.
+  if (const DeviceInfo* current_info =
+          local_device_info_provider_->GetLocalDeviceInfo();
+      current_info && !all_data_.contains(current_info->guid())) {
+    return;
+  }
+
   // Device info cannot be synced if the provider is not initialized. When it
   // gets initialized, local device info will be sent.
   if (!local_device_info_provider_->GetLocalDeviceInfo()) {
@@ -662,17 +698,21 @@ std::optional<ModelError> DeviceInfoSyncBridge::ApplyIncrementalSyncChanges(
   for (const std::unique_ptr<EntityChange>& change : entity_changes) {
     const std::string guid = change->storage_key();
 
+#if 0  // Brave: re-upload defeats removing other devices in the sync chain
     // Reupload local device if it was deleted from the server.
     if (local_cache_guid_ == guid &&
         change->type() == EntityChange::ACTION_DELETE) {
       has_tombstone_for_local_device = true;
       continue;
     }
+#endif
 
     // Ignore any remote changes that have a cache guid that is or was this
     // local device.
     if (device_info_prefs_->IsRecentLocalCacheGuid(guid)) {
-      continue;
+      if (change->type() != EntityChange::ACTION_DELETE) {
+        continue;
+      }
     }
 
     if (change->type() == EntityChange::ACTION_DELETE) {
@@ -1018,6 +1058,10 @@ void DeviceInfoSyncBridge::OnReadAllMetadata(
     return;
   }
 
+  if (!device_info_prefs_->IsResetDevicesProgressTokenDone()) {
+    metadata_batch->ClearProgressToken();
+    device_info_prefs_->SetResetDevicesProgressTokenDone();
+  }
   // In the regular case for sync being disabled, wait for MergeFullSyncData()
   // before initializing the LocalDeviceInfoProvider.
   if (!syncer::IsInitialSyncDone(
@@ -1264,6 +1308,7 @@ DeviceInfoSyncBridge::CountActiveDevicesByType() const {
 }
 
 void DeviceInfoSyncBridge::ExpireOldEntries() {
+  return;
   DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
   CHECK(store_);
   TRACE_EVENT0("sync", "DeviceInfoSyncBridge::ExpireOldEntries");
@@ -1298,4 +1343,72 @@ std::string DeriveAndroidBuildFingerprintPrefixForTesting(  // IN-TEST
   return DeriveAndroidBuildFingerprintPrefix(fingerprint);
 }
 
+namespace {
+
+constexpr int kFailedAttemtpsToAckDeviceDelete = 5;
+
+std::unique_ptr<DeviceInfoSpecifics> MakeLocalDeviceSpecifics(
+    const DeviceInfo& info) {
+  std::unique_ptr<DeviceInfoSpecifics> specifics =
+      MakeLocalDeviceSpecifics_ChromiumImpl(info);
+  specifics->mutable_brave_fields()->set_is_self_delete_supported(true);
+  return specifics;
+}
+
+}  // namespace
+
+void DeviceInfoSyncBridge::DeleteDeviceInfo(const std::string& client_id,
+                                            base::OnceClosure callback) {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+  TRACE_EVENT0("sync", "DeviceInfoSyncBridge::DeleteDeviceInfo");
+  CHECK(store_);
+  std::unique_ptr<WriteBatch> batch = store_->CreateWriteBatch();
+  change_processor()->Delete(client_id, DeletionOrigin::Unspecified(),
+                             batch->GetMetadataChangeList());
+  DeleteSpecifics(client_id, batch.get());
+  batch->GetMetadataChangeList()->ClearMetadata(client_id);
+  CommitAndNotify(std::move(batch), /*should_notify=*/true);
+  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
+      FROM_HERE,
+      base::BindOnce(&DeviceInfoSyncBridge::OnDeviceInfoDeleted,
+                     weak_ptr_factory_.GetWeakPtr(), client_id, 1,
+                     std::move(callback)),
+      base::Seconds(1));
+}
+
+void DeviceInfoSyncBridge::OnDeviceInfoDeleted(const std::string& client_id,
+                                               const int attempt,
+                                               base::OnceClosure callback) {
+  // Make sure the deleted device info is sent
+  if (change_processor()->IsEntityUnsynced(client_id) &&
+      attempt < kFailedAttemtpsToAckDeviceDelete) {
+    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
+        FROM_HERE,
+        base::BindOnce(&DeviceInfoSyncBridge::OnDeviceInfoDeleted,
+                       weak_ptr_factory_.GetWeakPtr(), client_id, attempt + 1,
+                       std::move(callback)),
+        base::Seconds(1));
+  } else {
+    std::move(callback).Run();
+  }
+}
+
+std::vector<DeviceInfo> DeviceInfoSyncBridge::GetAllBraveDeviceInfo() const {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+  TRACE_EVENT0("sync", "DeviceInfoSyncBridge::GetAllBraveDeviceInfo");
+  std::vector<DeviceInfo> list;
+  for (const auto& data : all_data_) {
+    list.push_back(SpecificsToModel(data.second.specifics()));
+  }
+  return list;
+}
+
+// Tucking this function away here because `DeviceInfoTracker` has not
+// translation unit, and the clang plugin wont allow the definition in the
+// header. This function has to provide a dead definition, otherwise there are
+// certain types of breakages that require patching upstream code.
+std::vector<DeviceInfo> DeviceInfoTracker::GetAllBraveDeviceInfo() const {
+  NOTREACHED() << "This function must be overriden";
+}
+
 }  // namespace syncer
