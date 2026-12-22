diff --git a/components/sync_device_info/fake_device_info_tracker.h b/components/sync_device_info/fake_device_info_tracker.h
index f5c5eea025a5fcae36257910a2af20f1866c4b54..edde174c56ba1d9ee8bd07911f04950b3b2edea3 100644
--- a/components/sync_device_info/fake_device_info_tracker.h
+++ b/components/sync_device_info/fake_device_info_tracker.h
@@ -38,6 +38,9 @@ class FakeDeviceInfoTracker : public DeviceInfoTracker {
   void RemoveObserver(Observer* observer) override;
   absl::flat_hash_map<DeviceInfo::FormFactor, int> CountActiveDevicesByType()
       const override;
+  void DeleteDeviceInfo(const std::string& client_id,
+                        base::OnceClosure callback) override;
+  std::vector<DeviceInfo> GetAllBraveDeviceInfo() const override;
   void ForcePulseForTest() override;
   bool IsRecentLocalCacheGuid(const std::string& cache_guid) const override;
 
