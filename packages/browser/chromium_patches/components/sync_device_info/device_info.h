diff --git a/components/sync_device_info/device_info.h b/components/sync_device_info/device_info.h
index 818c822d728721746196637afad9a5c53c108f9e..562c120c3ca1ed428521b5c0fb6ab796824296ca 100644
--- a/components/sync_device_info/device_info.h
+++ b/components/sync_device_info/device_info.h
@@ -17,11 +17,22 @@
 #include "base/containers/flat_set.h"
 #include "base/time/time.h"
 #include "base/types/strong_alias.h"
+#include "base/values.h"
 #include "components/desktop_to_mobile_promos/features.h"
 #include "components/sync/base/data_type.h"
 
 namespace syncer {
 
+// Whether a peer device supports being remotely told to delete itself.
+enum class SelfDeleteSupport {
+  kNotSupported,
+  kSupported,
+};
+
+}  // namespace syncer
+
+namespace syncer {
+
 // A class that holds information regarding the properties of a device.
 class DeviceInfo {
  public:
@@ -254,7 +265,8 @@ class DeviceInfo {
       base::flat_set<std::string> glic_experimental_triggering_capabilities,
       std::optional<std::string> android_os_build_fingerprint_prefix,
       std::optional<PersonalContextInfo> personal_context_info,
-      std::optional<BrowserActuatorInfo> browser_actuator_info);
+      std::optional<BrowserActuatorInfo> browser_actuator_info,
+      SelfDeleteSupport self_delete_support = SelfDeleteSupport::kNotSupported);
 
   DeviceInfo& operator=(const DeviceInfo&) = delete;
 
@@ -403,6 +415,20 @@ class DeviceInfo {
   void set_glic_experimental_triggering_capabilities(
       const base::flat_set<std::string>& capabilities);
 
+  DeviceInfo(DeviceInfo&&);
+
+  SelfDeleteSupport self_delete_support() const { return self_delete_support_; }
+  void set_self_delete_support(SelfDeleteSupport self_delete_support) {
+    self_delete_support_ = self_delete_support;
+  }
+  // Gets the OS in string form.
+  std::string GetOSString() const;
+  // Gets the device type in string form.
+  std::string GetDeviceTypeString() const;
+  // Converts the DeviceInfo values to a JS friendly DictionaryValue,
+  // which extension APIs can expose to third party apps.
+  base::DictValue ToValue() const;
+
  private:
   // Used by DeepCopyForTesting().
   DeviceInfo(const DeviceInfo& other);
@@ -487,6 +513,7 @@ class DeviceInfo {
   // |IsStoredLocalDeviceInfoStillAccurate| in device_info_sync_bridge.cc or
   // else changes in that member might not trigger uploads of updated
   // DeviceInfos.
+  SelfDeleteSupport self_delete_support_;
 };
 
 }  // namespace syncer
