diff --git a/extensions/browser/process_manager.cc b/extensions/browser/process_manager.cc
index 017b5107b3e317a4c28889b33518fc7285a1fd63..9b3d90d4c1df8a2b57b0d3ead1e7cd7e0c3c734c 100644
--- a/extensions/browser/process_manager.cc
+++ b/extensions/browser/process_manager.cc
@@ -25,6 +25,7 @@
 #include "base/time/time.h"
 #include "base/trace_event/trace_event.h"
 #include "base/uuid.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
 #include "components/back_forward_cache/back_forward_cache_disable.h"
 #include "components/back_forward_cache/disabled_reason_id.h"
 #include "content/public/browser/browser_context.h"
@@ -1000,6 +1001,19 @@ void ProcessManager::StartTrackingServiceWorkerRunningInstance(
   all_running_extension_workers_.Add(worker_id, browser_context_);
   worker_context_ids_[worker_id] = base::Uuid::GenerateRandomV4();
 
+  // Product extension workers provide browser services even without an open
+  // extension page. Keep each running instance alive until tracking stops;
+  // the matching UUID must be released before its worker identity is removed.
+  if (sumo::IsAgentExtension(worker_id.extension_id)) {
+    base::Uuid keepalive_uuid = IncrementServiceWorkerKeepaliveCount(
+        worker_id,
+        content::ServiceWorkerExternalRequestTimeoutType::kDoesNotTimeout,
+        Activity::PROCESS_MANAGER, "sumo_permanent_keepalive");
+    sumo_permanent_keepalives_[worker_id] = keepalive_uuid;
+    VLOG(1) << "sumo: Added permanent keepalive for extension "
+            << worker_id.extension_id;
+  }
+
   // Observe the RenderProcessHost for cleaning up on process shutdown.
   bool inserted = worker_process_to_extension_ids_[worker_id.render_process_id]
                       .insert(worker_id.extension_id)
@@ -1098,11 +1112,23 @@ void ProcessManager::StopTrackingServiceWorkerRunningInstance(
     return;
   }
 
+  // Balance the Sumo lifetime request while the worker is still tracked.
+  auto keepalive_iter = sumo_permanent_keepalives_.find(worker_id);
+  if (keepalive_iter != sumo_permanent_keepalives_.end()) {
+    DecrementServiceWorkerKeepaliveCount(worker_id, keepalive_iter->second,
+                                         Activity::PROCESS_MANAGER,
+                                         "sumo_permanent_keepalive");
+    sumo_permanent_keepalives_.erase(keepalive_iter);
+    VLOG(1) << "sumo: Removed permanent keepalive for extension "
+            << worker_id.extension_id;
+  }
+
   all_running_extension_workers_.Remove(worker_id);
   worker_context_ids_.erase(worker_id);
-  for (auto& observer : observer_list_)
+  for (auto& observer : observer_list_) {
     observer.OnStoppedTrackingServiceWorkerInstance(*browser_context(),
                                                     worker_id);
+  }
 }
 
 // TODO(crbug.com/40936639): Deduplicate this method with it's other overload
