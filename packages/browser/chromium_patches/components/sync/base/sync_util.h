diff --git a/components/sync/base/sync_util.h b/components/sync/base/sync_util.h
index 7569658db8cf32404fc9cdddb7b3bb3cee06a168..a6bac7741718646714d107801d893d56f0ec98d4 100644
--- a/components/sync/base/sync_util.h
+++ b/components/sync/base/sync_util.h
@@ -20,12 +20,13 @@ namespace syncer {
 namespace internal {
 
 // Default sync server URL. Visible for testing.
-inline constexpr char kSyncServerUrl[] =
-    "https://clients4.google.com/chrome-sync";
+// Sumo: a closed local port. The real URL is sumo-link's sync listener on this
+// PC (SyncServiceImpl::InitParams::sumo_sync_service_url); without it sync goes
+// nowhere, never to Google's or Brave's servers.
+inline constexpr char kSyncServerUrl[] = "http://127.0.0.1:9/v2";
 
 // Sync server URL for dev channel users. Visible for testing.
-inline constexpr char kSyncDevServerUrl[] =
-    "https://clients4.google.com/chrome-sync/dev";
+inline constexpr char kSyncDevServerUrl[] = "http://127.0.0.1:9/v2";
 
 // Formats user agent string from system string and channel. Visible for
 // testing.
