diff --git a/third_party/blink/renderer/modules/webaudio/realtime_analyser.h b/third_party/blink/renderer/modules/webaudio/realtime_analyser.h
index e730d013fc346658846f0b3570ca2708bc09aa9b..b3763b9d86d00f79300f38f9ffa5287e092b47cf 100644
--- a/third_party/blink/renderer/modules/webaudio/realtime_analyser.h
+++ b/third_party/blink/renderer/modules/webaudio/realtime_analyser.h
@@ -77,6 +77,10 @@ class RealtimeAnalyser final {
   // if memory allocation failed.
   bool InitializeBuffers(unsigned render_quantum_frames);
 
+  // Sumo Shields: fingerprinting protection: the input is scaled by this
+  // factor (1 = off). Set once at creation, before any audio runs.
+  void SetSumoAudioFactor(float factor) { sumo_audio_factor_ = factor; }
+
  private:
   unsigned GetWriteIndex() const {
     return write_index_.load(std::memory_order_acquire);
@@ -87,6 +91,8 @@ class RealtimeAnalyser final {
 
   void DoFFTAnalysis();
 
+  float sumo_audio_factor_ = 1.0f;
+
   // The audio thread writes the input audio here.
   AudioFloatArray input_buffer_;
   std::atomic_uint write_index_ = 0;
