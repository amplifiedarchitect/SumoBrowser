diff --git a/components/content_settings/renderer/content_settings_agent_impl.cc b/components/content_settings/renderer/content_settings_agent_impl.cc
index c6726784b6fc990a8ff2655fda928bd3279586b7..ae736b627c6019fd563eae518d73b4d213343335 100644
--- a/components/content_settings/renderer/content_settings_agent_impl.cc
+++ b/components/content_settings/renderer/content_settings_agent_impl.cc
@@ -377,6 +377,10 @@ bool ContentSettingsAgentImpl::ShouldAutoupgradeMixedContent() {
   return true;
 }
 
+base::Token ContentSettingsAgentImpl::SumoFarblingToken() {
+  return sumo_farbling_token_;
+}
+
 RendererContentSettingRules*
 ContentSettingsAgentImpl::GetRendererContentSettingRules() {
   return content_setting_rules_.get();
