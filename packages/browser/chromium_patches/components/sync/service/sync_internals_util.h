diff --git a/components/sync/service/sync_internals_util.h b/components/sync/service/sync_internals_util.h
index 9343d8fdb8fe3651dbfce819927c22da6c286a73..1de131fb751b99c3e1d35ebe72b6260c580f609c 100644
--- a/components/sync/service/sync_internals_util.h
+++ b/components/sync/service/sync_internals_util.h
@@ -82,6 +82,19 @@ std::string TransportStateStringToDebugString(
 // Note that `service` may be null.
 // If `include_sensitive_data` is false, Personally Identifiable Information
 // won't be included in the return value.
+base::DictValue ConstructAboutInformation_ChromiumImpl(
+    IncludeSensitiveData include_sensitive_data,
+    SyncService* service,
+    const std::string& channel);
+
+}  // namespace sync_ui_util
+
+}  // namespace syncer
+
+namespace syncer {
+
+namespace sync_ui_util {
+
 base::DictValue ConstructAboutInformation(
     IncludeSensitiveData include_sensitive_data,
     SyncService* service,
