diff --git a/components/sync/protocol/proto_visitors.h b/components/sync/protocol/proto_visitors.h
index 9320f12e698510bebaaa1b074d3f05d11dde07bc..fac3ab2c64ef5ed334a54738d9c2180d24337850 100644
--- a/components/sync/protocol/proto_visitors.h
+++ b/components/sync/protocol/proto_visitors.h
@@ -619,6 +619,10 @@ VISIT_PROTO_FIELDS(const sync_pb::DeletionOrigin& proto) {
   VISIT_ENUM(google_play_services_device_form_factor);
 }
 
+VISIT_PROTO_FIELDS(const sync_pb::BraveSpecificFields& proto) {
+  VISIT(is_self_delete_supported);
+}
+
 VISIT_PROTO_FIELDS(const sync_pb::DeviceInfoSpecifics& proto) {
   VISIT(cache_guid);
   VISIT(client_name);
@@ -628,6 +632,7 @@ VISIT_PROTO_FIELDS(const sync_pb::DeviceInfoSpecifics& proto) {
   VISIT(signin_scoped_device_id);
   VISIT(last_updated_timestamp);
   VISIT(feature_fields);
+  VISIT(brave_fields);
   VISIT(sharing_fields);
   VISIT(model);
   VISIT(manufacturer);
