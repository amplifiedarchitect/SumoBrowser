diff --git a/extensions/browser/process_manager.h b/extensions/browser/process_manager.h
index b9acc58635cd68bd56d9258e8cdaf95f076de605..f5ecbe462f4e1ae04008e2db630d46785bc4ea69 100644
--- a/extensions/browser/process_manager.h
+++ b/extensions/browser/process_manager.h
@@ -450,6 +450,11 @@ class ProcessManager : public KeyedService,
   // A map of the active service worker keepalives.
   ServiceWorkerKeepaliveDataMap service_worker_keepalives_;
 
+  // Sumo: Maps WorkerId to keepalive UUID for Sumo extensions that
+  // should never be terminated. These permanent keepalives prevent the service
+  // worker from being killed due to inactivity.
+  std::map<WorkerId, base::Uuid> sumo_permanent_keepalives_;
+
   // Must be last member, see doc on WeakPtrFactory.
   base::WeakPtrFactory<ProcessManager> weak_ptr_factory_{this};
 };
