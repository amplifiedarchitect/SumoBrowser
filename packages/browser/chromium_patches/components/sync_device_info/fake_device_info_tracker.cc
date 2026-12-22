diff --git a/components/sync_device_info/fake_device_info_tracker.cc b/components/sync_device_info/fake_device_info_tracker.cc
index 52ede7467ee8a7ca7d7088bd5914d94e08ca2647..ff28d0c80b5f8b8b3eef99fe570bf9956b14ece0 100644
--- a/components/sync_device_info/fake_device_info_tracker.cc
+++ b/components/sync_device_info/fake_device_info_tracker.cc
@@ -142,4 +142,11 @@ void FakeDeviceInfoTracker::SetLocalCacheGuid(const std::string& cache_guid) {
   local_device_cache_guid_ = cache_guid;
 }
 
+void FakeDeviceInfoTracker::DeleteDeviceInfo(const std::string& client_id,
+                                             base::OnceClosure callback) {}
+
+std::vector<DeviceInfo> FakeDeviceInfoTracker::GetAllBraveDeviceInfo() const {
+  return std::vector<DeviceInfo>();
+}
+
 }  // namespace syncer
