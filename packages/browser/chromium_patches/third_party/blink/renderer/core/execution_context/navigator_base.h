diff --git a/third_party/blink/renderer/core/execution_context/navigator_base.h b/third_party/blink/renderer/core/execution_context/navigator_base.h
index c19ffa6ff9e17399d64a3895c25fd032bdffec92..5cc639d1104e7b4a330e8381d9798383ad903abe 100644
--- a/third_party/blink/renderer/core/execution_context/navigator_base.h
+++ b/third_party/blink/renderer/core/execution_context/navigator_base.h
@@ -55,6 +55,9 @@ class CORE_EXPORT NavigatorBase : public ScriptWrappable,
   void Trace(Visitor* visitor) const override;
 
   unsigned int hardwareConcurrency() const override;
+  // Sumo Shields: hides NavigatorDeviceMemory::deviceMemory() for the
+  // bindings, to farble it with this navigator's context.
+  float deviceMemory() const;
 
  protected:
   ExecutionContext* GetUAExecutionContext() const override;
