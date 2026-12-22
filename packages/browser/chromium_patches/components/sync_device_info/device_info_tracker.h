diff --git a/components/sync_device_info/device_info_tracker.h b/components/sync_device_info/device_info_tracker.h
index 344e38409eed2e0ad9e61c95286ffe500fda3a0e..cc866cf248c3153f3627c77038ef49265c07e412 100644
--- a/components/sync_device_info/device_info_tracker.h
+++ b/components/sync_device_info/device_info_tracker.h
@@ -8,6 +8,7 @@
 #include <string>
 #include <vector>
 
+#include "base/functional/callback.h"
 #include "components/sync_device_info/device_info.h"
 #include "third_party/abseil-cpp/absl/container/flat_hash_map.h"
 
@@ -66,6 +67,9 @@ class DeviceInfoTracker {
   // A function to to allow tests to ensure active devices. If called when the
   // local device info provider is not initialized, will force update after
   // initialization.
+  virtual void DeleteDeviceInfo(const std::string& client_id,
+                                base::OnceClosure callback) {}
+  virtual std::vector<DeviceInfo> GetAllBraveDeviceInfo() const;
   virtual void ForcePulseForTest() = 0;
   // Returns if the provided |cache_guid| is the current device cache_guid for
   // the current device or was of the recently used.
