diff --git a/third_party/blink/renderer/modules/webaudio/analyser_node.cc b/third_party/blink/renderer/modules/webaudio/analyser_node.cc
index 4bc4b15f4b7ed282c9a42b312d26cda59c886360..abba410cecb19856267e7e9ae85e4b66f2d54d46 100644
--- a/third_party/blink/renderer/modules/webaudio/analyser_node.cc
+++ b/third_party/blink/renderer/modules/webaudio/analyser_node.cc
@@ -26,6 +26,7 @@
 #include "third_party/blink/renderer/modules/webaudio/analyser_node.h"
 
 #include "third_party/blink/renderer/bindings/modules/v8/v8_analyser_options.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/blink/renderer/modules/webaudio/analyser_handler.h"
 #include "third_party/blink/renderer/modules/webaudio/audio_graph_tracer.h"
 #include "third_party/blink/renderer/modules/webaudio/base_audio_context.h"
@@ -34,6 +35,9 @@ namespace blink {
 
 AnalyserNode::AnalyserNode(BaseAudioContext& context) : AudioNode(context) {
   SetHandler(AnalyserHandler::Create(*this, context.sampleRate()));
+  // Sumo Shields: fingerprinting protection for what the analyser reports.
+  GetAnalyserHandler().SetSumoAudioFactor(
+      sumo_farbling::AudioFactor(context.GetExecutionContext()));
 }
 
 AnalyserNode* AnalyserNode::Create(BaseAudioContext& context,
