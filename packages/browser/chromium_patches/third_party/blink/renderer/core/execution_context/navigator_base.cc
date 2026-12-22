diff --git a/third_party/blink/renderer/core/execution_context/navigator_base.cc b/third_party/blink/renderer/core/execution_context/navigator_base.cc
index 83f427c5ec9b75cbf41935af9935f9fa293ea11c..253772be28eee16cec1c6e81dabc6758ab688db0 100644
--- a/third_party/blink/renderer/core/execution_context/navigator_base.cc
+++ b/third_party/blink/renderer/core/execution_context/navigator_base.cc
@@ -10,6 +10,7 @@
 #include "third_party/blink/renderer/core/execution_context/execution_context.h"
 #include "third_party/blink/renderer/core/frame/navigator_concurrent_hardware.h"
 #include "third_party/blink/renderer/core/probe/core_probes.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 #include "third_party/blink/renderer/platform/runtime_enabled_features.h"
 #include "third_party/blink/renderer/platform/wtf/text/string_builder.h"
 
@@ -84,9 +85,18 @@ void NavigatorBase::Trace(Visitor* visitor) const {
   Supplementable<NavigatorBase>::Trace(visitor);
 }
 
+float NavigatorBase::deviceMemory() const {
+  // Sumo Shields: fingerprinting protection.
+  return sumo_farbling::DeviceMemory(GetExecutionContext(),
+                                     NavigatorDeviceMemory::deviceMemory());
+}
+
 unsigned int NavigatorBase::hardwareConcurrency() const {
   unsigned int hardware_concurrency =
       NavigatorConcurrentHardware::hardwareConcurrency();
+  // Sumo Shields: fingerprinting protection.
+  hardware_concurrency = sumo_farbling::HardwareConcurrency(
+      GetExecutionContext(), hardware_concurrency);
 
   probe::ApplyHardwareConcurrencyOverride(
       probe::ToCoreProbeSink(GetExecutionContext()), hardware_concurrency);
