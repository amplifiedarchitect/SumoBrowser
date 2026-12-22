diff --git a/components/sync/engine/sync_scheduler.h b/components/sync/engine/sync_scheduler.h
index b27111f4b04481d6a0128f4ca10de9c36e3c185a..a6b23bccf03a928cfbe1608eb886607e182a38a7 100644
--- a/components/sync/engine/sync_scheduler.h
+++ b/components/sync/engine/sync_scheduler.h
@@ -10,6 +10,7 @@
 #include "base/time/time.h"
 #include "components/sync/base/sync_invalidation.h"
 #include "components/sync/engine/cycle/sync_cycle.h"
+#include "components/sync/engine/sync_protocol_error.h"
 #include "services/network/public/mojom/network_change_manager.mojom.h"
 
 namespace syncer {
@@ -89,6 +90,8 @@ class SyncScheduler : public SyncCycle::Delegate {
   virtual void SetNotificationsEnabled(bool notifications_enabled) = 0;
 
   // Called when credentials are updated by the user.
+  virtual void SchedulePermanentlyDeleteAccount(
+      base::OnceCallback<void(const SyncProtocolError&)> callback) {}
   virtual void OnCredentialsUpdated() = 0;
 
   // Called when the network layer detects a connection status change.
