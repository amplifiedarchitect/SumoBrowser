diff --git a/components/sync_device_info/device_info_prefs.h b/components/sync_device_info/device_info_prefs.h
index 9d46a240c0338d2e07ce3cad8ab0a552544a3746..5bd737be5e5d5bae4833b060d995f16180b0e94d 100644
--- a/components/sync_device_info/device_info_prefs.h
+++ b/components/sync_device_info/device_info_prefs.h
@@ -21,6 +21,9 @@ namespace syncer {
 // Use this for determining if a cache guid was recently used by this device.
 class DeviceInfoPrefs {
  public:
+  static void RegisterProfilePrefs_ChromiumImpl(PrefRegistrySimple* registry);
+  void SetResetDevicesProgressTokenDone();
+  bool IsResetDevicesProgressTokenDone();
   static void RegisterProfilePrefs(PrefRegistrySimple* registry);
 
   // |pref_service| and |clock| must outlive this class and be non null.
