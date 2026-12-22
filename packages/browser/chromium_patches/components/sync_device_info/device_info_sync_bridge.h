diff --git a/components/sync_device_info/device_info_sync_bridge.h b/components/sync_device_info/device_info_sync_bridge.h
index fef111f8900a87487e3aecd5460827fcfcebe66f..d37ab7c7374938b77e55fbb7816ab327bd3d1dfb 100644
--- a/components/sync_device_info/device_info_sync_bridge.h
+++ b/components/sync_device_info/device_info_sync_bridge.h
@@ -115,6 +115,13 @@ class DeviceInfoSyncBridge : public DataTypeSyncBridge,
   bool IsPulseTimerRunningForTest() const;
   void ForcePulseForTest() override;
 
+  void DeleteDeviceInfo(const std::string& client_id,
+                        base::OnceClosure callback) override;
+  std::vector<DeviceInfo> GetAllBraveDeviceInfo() const override;
+  void OnDeviceInfoDeleted(const std::string& client_id,
+                           const int attempt,
+                           base::OnceClosure callback);
+
  private:
   class ImmutableDeviceInfoAndSpecifics {
    public:
