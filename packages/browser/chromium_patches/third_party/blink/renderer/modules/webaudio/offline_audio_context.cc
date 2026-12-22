diff --git a/third_party/blink/renderer/modules/webaudio/offline_audio_context.cc b/third_party/blink/renderer/modules/webaudio/offline_audio_context.cc
index a798c39c5263e554667b6f202c209b87710881ee..63e77dbfbad75035ab5881c4c685016ebe65c05d 100644
--- a/third_party/blink/renderer/modules/webaudio/offline_audio_context.cc
+++ b/third_party/blink/renderer/modules/webaudio/offline_audio_context.cc
@@ -39,6 +39,7 @@
 #include "third_party/blink/renderer/core/dom/dom_exception.h"
 #include "third_party/blink/renderer/core/execution_context/execution_context.h"
 #include "third_party/blink/renderer/core/frame/local_dom_window.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/blink/renderer/modules/webaudio/audio_listener.h"
 #include "third_party/blink/renderer/modules/webaudio/deferred_task_handler.h"
 #include "third_party/blink/renderer/modules/webaudio/offline_audio_completion_event.h"
@@ -604,6 +605,15 @@ void OfflineAudioContext::OnChunkRendered() {
   Member<AudioBuffer> rendered_buffer = pending_render_targets_.front();
 
   CHECK(rendered_buffer);
+  // Sumo Shields: fingerprinting protection: the rendered samples scaled by
+  // the site's factor (under 0.1 %) before the page sees them.
+  if (sumo_farbling::AudioFactor(GetExecutionContext()) != 1.0f) {
+    for (unsigned i = 0; i < rendered_buffer->numberOfChannels(); ++i) {
+      if (NotShared<DOMFloat32Array> data = rendered_buffer->getChannelData(i)) {
+        sumo_farbling::FarbleAudio(GetExecutionContext(), data->AsSpan());
+      }
+    }
+  }
   // Keep the target queued across `Resolve()` so synchronous thenable getters
   // can enqueue more chunks without starting a duplicate render.
   resolver->Resolve(rendered_buffer.Get());
