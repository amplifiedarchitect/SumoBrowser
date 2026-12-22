diff --git a/third_party/blink/renderer/modules/webaudio/analyser_handler.h b/third_party/blink/renderer/modules/webaudio/analyser_handler.h
index e7e7d57b85176e33737325ce461635ac632a1222..02e81558cfc671998758f71d332d833857b87ab5 100644
--- a/third_party/blink/renderer/modules/webaudio/analyser_handler.h
+++ b/third_party/blink/renderer/modules/webaudio/analyser_handler.h
@@ -57,6 +57,11 @@ class AnalyserHandler final : public AudioHandler {
     analyser_.GetByteTimeDomainData(array);
   }
 
+  // Sumo Shields: see RealtimeAnalyser::SetSumoAudioFactor.
+  void SetSumoAudioFactor(float factor) {
+    analyser_.SetSumoAudioFactor(factor);
+  }
+
  private:
   AnalyserHandler(AudioNode&, float sample_rate);
 
