diff --git a/components/sync_device_info/device_info_prefs.cc b/components/sync_device_info/device_info_prefs.cc
index 8cca72eac0cdfaf35e378aceb93a06a2b311c937..ca027376ac9bb79a49649c749bbcf7adeb6c8147 100644
--- a/components/sync_device_info/device_info_prefs.cc
+++ b/components/sync_device_info/device_info_prefs.cc
@@ -47,7 +47,8 @@ bool MatchesGuidInDictionary(const base::Value& dict,
 }  // namespace
 
 // static
-void DeviceInfoPrefs::RegisterProfilePrefs(PrefRegistrySimple* registry) {
+void DeviceInfoPrefs::RegisterProfilePrefs_ChromiumImpl(
+    PrefRegistrySimple* registry) {
   registry->RegisterListPref(kDeviceInfoRecentGUIDsWithTimestamps);
 }
 
@@ -122,4 +123,28 @@ void DeviceInfoPrefs::GarbageCollectExpiredCacheGuids() {
   });
 }
 
+namespace {
+
+// Preference name for storing the time when reset of progress token for devices
+// was done. This happens when we need to re-fetch the devices which were
+// expired and are hidden on the client but still present on the server.
+constexpr char kResetDevicesProgressTokenTime[] =
+    "brave_sync_v2.reset_devices_progress_token_time";
+
+}  // namespace
+
+bool DeviceInfoPrefs::IsResetDevicesProgressTokenDone() {
+  base::Time time = pref_service_->GetTime(kResetDevicesProgressTokenTime);
+  return !time.is_null();
+}
+
+void DeviceInfoPrefs::SetResetDevicesProgressTokenDone() {
+  pref_service_->SetTime(kResetDevicesProgressTokenTime, base::Time::Now());
+}
+
+void DeviceInfoPrefs::RegisterProfilePrefs(PrefRegistrySimple* registry) {
+  registry->RegisterTimePref(kResetDevicesProgressTokenTime, base::Time());
+  RegisterProfilePrefs_ChromiumImpl(registry);
+}
+
 }  // namespace syncer
