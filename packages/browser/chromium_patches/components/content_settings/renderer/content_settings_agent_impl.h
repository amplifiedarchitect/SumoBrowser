diff --git a/components/content_settings/renderer/content_settings_agent_impl.h b/components/content_settings/renderer/content_settings_agent_impl.h
index effecef5f3363d57c1c2ea8389b54863e6dfe64f..ef8986aa1bdccf584e60e950bd0929ce94258229 100644
--- a/components/content_settings/renderer/content_settings_agent_impl.h
+++ b/components/content_settings/renderer/content_settings_agent_impl.h
@@ -84,6 +84,12 @@ class ContentSettingsAgentImpl
   bool AllowRunningInsecureContent(bool allowed_per_settings,
                                    const blink::WebURL& url) override;
   bool ShouldAutoupgradeMixedContent() override;
+  base::Token SumoFarblingToken() override;
+
+  // Sumo Shields: set at each document start by the Shields frame observer.
+  void SetSumoFarblingToken(const base::Token& token) {
+    sumo_farbling_token_ = token;
+  }
 
   bool allow_running_insecure_content() const {
     return allow_running_insecure_content_;
@@ -132,6 +138,9 @@ class ContentSettingsAgentImpl
   // Insecure content may be permitted for the duration of this render view.
   bool allow_running_insecure_content_ = false;
 
+  // Sumo Shields: zero = fingerprinting protection off for this frame.
+  base::Token sumo_farbling_token_;
+
   std::unique_ptr<RendererContentSettingRules> content_setting_rules_ = nullptr;
 
   // Stores if images, scripts, and plugins have actually been blocked.
