diff --git a/third_party/blink/renderer/core/core_initializer.cc b/third_party/blink/renderer/core/core_initializer.cc
index 2e293d4b493fe17f209fedb6b6133bfb68889b15..faa12a79932afc3b2267b619a2d8df8d53b226e9 100644
--- a/third_party/blink/renderer/core/core_initializer.cc
+++ b/third_party/blink/renderer/core/core_initializer.cc
@@ -72,6 +72,7 @@
 #include "third_party/blink/renderer/platform/weborigin/security_policy.h"
 #include "third_party/blink/renderer/platform/wtf/allocator/partitions.h"
 #include "third_party/blink/renderer/platform/wtf/text/atomic_string_table.h"
+#include "third_party/blink/renderer/core/sumo/sumo_farbling.h"
 
 namespace blink {
 
@@ -95,6 +96,8 @@ void CoreInitializer::Initialize() {
   // Initialize must be called once by singleton ModulesInitializer.
   DCHECK(!instance_);
   instance_ = this;
+  // Sumo Shields: font fingerprinting protection reaches the platform fonts.
+  sumo_farbling::Init();
   // Note: in order to add core static strings for a new module (1)
   // the value of 'coreStaticStringsCount' must be updated with the
   // added strings count, (2) if the added strings are quialified names
