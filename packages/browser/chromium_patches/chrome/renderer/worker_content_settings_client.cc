diff --git a/chrome/renderer/worker_content_settings_client.cc b/chrome/renderer/worker_content_settings_client.cc
index 6ea8ca7287d0d97a75e47ceeb00eeffdf7d39a6e..c6b65076eae38fe5d77477a0ff916fee0a657d5c 100644
--- a/chrome/renderer/worker_content_settings_client.cc
+++ b/chrome/renderer/worker_content_settings_client.cc
@@ -36,6 +36,7 @@ WorkerContentSettingsClient::WorkerContentSettingsClient(
       content_settings::ContentSettingsAgentImpl::Get(render_frame);
   if (agent) {
     allow_running_insecure_content_ = agent->allow_running_insecure_content();
+    sumo_farbling_token_ = agent->SumoFarblingToken();
     RendererContentSettingRules* rules =
         agent->GetRendererContentSettingRules();
     if (rules) {
@@ -55,6 +56,7 @@ WorkerContentSettingsClient::WorkerContentSettingsClient(
       site_for_cookies_(other.site_for_cookies_),
       top_frame_origin_(other.top_frame_origin_),
       allow_running_insecure_content_(other.allow_running_insecure_content_),
+      sumo_farbling_token_(other.sumo_farbling_token_),
       frame_token_(other.frame_token_) {
   other.EnsureContentSettingsManager();
   other.content_settings_manager_->Clone(
@@ -126,6 +128,10 @@ bool WorkerContentSettingsClient::ShouldAutoupgradeMixedContent() {
   return false;
 }
 
+base::Token WorkerContentSettingsClient::SumoFarblingToken() {
+  return sumo_farbling_token_;
+}
+
 void WorkerContentSettingsClient::EnsureContentSettingsManager() const {
   // Lazily bind `content_settings_manager_` so it is bound on the right thread.
   if (content_settings_manager_)
