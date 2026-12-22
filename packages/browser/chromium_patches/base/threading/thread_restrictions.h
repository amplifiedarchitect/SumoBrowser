diff --git a/base/threading/thread_restrictions.h b/base/threading/thread_restrictions.h
index 2fab04e1b9e5b0857897a25c0c635aa66156126a..83bded7cd0faebf8552c873bceea58b9b0782ab4 100644
--- a/base/threading/thread_restrictions.h
+++ b/base/threading/thread_restrictions.h
@@ -205,6 +205,9 @@ namespace scheduler {
 class NonMainThreadImpl;
 }
 }  // namespace blink
+namespace sumo {
+class SumoServerManager;
+}  // namespace sumo
 namespace cc {
 class CategorizedWorkerPoolJob;
 class CategorizedWorkerPool;
@@ -624,6 +627,7 @@ class BASE_EXPORT ScopedAllowBlocking {
   friend class base::win::ScopedAllowBlockingForUser32AndGdi32;
   friend class base::win::ScopedAllowBlockingForUserAccountControl;
   friend class blink::DiskDataAllocator;
+  friend class sumo::SumoServerManager;
   friend class chromecast::CrashUtil;
   friend class content::BrowserProcessIOThread;
   friend class content::DWriteFontProxyImpl;
@@ -772,6 +776,7 @@ class BASE_EXPORT ScopedAllowBaseSyncPrimitives {
   friend class base::SimpleThread;
   friend class base::internal::GetAppOutputScopedAllowBaseSyncPrimitives;
   friend class blink::SourceStream;
+  friend class sumo::SumoServerManager;
   friend class blink::VideoTrackRecorderImplContextProvider;
   friend class blink::WorkerThread;
   friend class blink::scheduler::NonMainThreadImpl;
