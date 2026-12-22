diff --git a/third_party/blink/renderer/modules/webaudio/realtime_analyser.cc b/third_party/blink/renderer/modules/webaudio/realtime_analyser.cc
index 3a6e46a39f4a5687fa7a781d96433251f9dda581..363adaf54ecc0a93d40743cb215b4305f1e277eb 100644
--- a/third_party/blink/renderer/modules/webaudio/realtime_analyser.cc
+++ b/third_party/blink/renderer/modules/webaudio/realtime_analyser.cc
@@ -244,6 +244,12 @@ void RealtimeAnalyser::WriteInput(AudioBus* bus, uint32_t frames_to_process) {
   // Then save the result in the m_inputBuffer at the appropriate place.
   down_mix_bus_->Zero();
   down_mix_bus_->SumFrom(*bus);
+  if (sumo_audio_factor_ != 1.0f) {
+    for (float& sample :
+         down_mix_bus_->Channel(0)->MutableSpan().first(frames_to_process)) {
+      sample *= sumo_audio_factor_;
+    }
+  }
 
   base::span<const float> src =
       down_mix_bus_->Channel(0)->Span().first(frames_to_process);
