diff --git a/components/sync_device_info/device_info.cc b/components/sync_device_info/device_info.cc
index 22b9914b307309e43b14de4bdc983e107d1963b6..c2a351dc95d381cb748201a00eabe065ef5fccea 100644
--- a/components/sync_device_info/device_info.cc
+++ b/components/sync_device_info/device_info.cc
@@ -8,6 +8,7 @@
 #include <utility>
 
 #include "base/memory/ptr_util.h"
+#include "base/values.h"
 
 namespace syncer {
 
@@ -89,7 +90,8 @@ DeviceInfo::DeviceInfo(
     base::flat_set<std::string> glic_experimental_triggering_capabilities,
     std::optional<std::string> android_os_build_fingerprint_prefix,
     std::optional<PersonalContextInfo> personal_context_info,
-    std::optional<BrowserActuatorInfo> browser_actuator_info)
+    std::optional<BrowserActuatorInfo> browser_actuator_info,
+    SelfDeleteSupport self_delete_support)
     : guid_(guid),
       client_name_(client_name),
       chrome_version_(chrome_version),
@@ -122,7 +124,8 @@ DeviceInfo::DeviceInfo(
       glic_experimental_triggering_capabilities_(
           std::move(glic_experimental_triggering_capabilities)),
       personal_context_info_(std::move(personal_context_info)),
-      browser_actuator_info_(std::move(browser_actuator_info)) {}
+      browser_actuator_info_(std::move(browser_actuator_info)),
+      self_delete_support_(self_delete_support) {}
 
 DeviceInfo::DeviceInfo(const DeviceInfo& other) = default;
 
@@ -333,4 +336,64 @@ void DeviceInfo::set_auto_sign_out_last_signin_timestamp(
   auto_sign_out_last_signin_timestamp_ = time;
 }
 
+// Paired with the in-class declaration injected by
+// rewrite/components/sync_device_info/device_info.h.toml. The destructor is
+// also out-of-line in upstream; we follow the same pattern here so all
+// special-member definitions stay together at file scope.
+DeviceInfo::DeviceInfo(DeviceInfo&&) = default;
+
+std::string DeviceInfo::GetOSString() const {
+  switch (os_type()) {
+    case OsType::kUnknown:
+      return "unknown";
+    case OsType::kWindows:
+      return "win";
+    case OsType::kMac:
+      return "mac";
+    case OsType::kLinux:
+      return "linux";
+    case OsType::kChromeOsAsh:
+    case OsType::kChromeOsLacros:
+      return "chrome_os";
+    case OsType::kAndroid:
+      return "android";
+    case OsType::kIOS:
+      return "ios";
+    case OsType::kFuchsia:
+      return "fuchisa";
+  }
+}
+
+std::string DeviceInfo::GetDeviceTypeString() const {
+  switch (form_factor()) {
+    case FormFactor::kUnknown:
+      return "unknown";
+    case FormFactor::kDesktop:
+      return "desktop_or_laptop";
+    case FormFactor::kPhone:
+      return "phone";
+    case FormFactor::kTablet:
+      return "tablet";
+    case FormFactor::kAutomotive:
+      return "tablet";
+    case FormFactor::kWearable:
+      return "tablet";
+    case FormFactor::kTv:
+      return "tablet";
+  }
+}
+
+base::DictValue DeviceInfo::ToValue() const {
+  base::DictValue dict;
+  dict.Set("name", client_name());
+  dict.Set("id", public_id());
+  dict.Set("os", GetOSString());
+  dict.Set("type", GetDeviceTypeString());
+  dict.Set("chromeVersion", chrome_version());
+  dict.Set("lastUpdatedTimestamp",
+           static_cast<int>(last_updated_timestamp().ToTimeT()));
+  dict.Set("hasSharingInfo", sharing_info().has_value());
+  return dict;
+}
+
 }  // namespace syncer
