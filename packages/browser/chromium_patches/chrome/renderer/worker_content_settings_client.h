diff --git a/chrome/renderer/worker_content_settings_client.h b/chrome/renderer/worker_content_settings_client.h
index 45d18966ae884eacc9fc3ed6d69e0f3a854c71cf..8823e356ef874c960f168d9a156690b48cb0fc7e 100644
--- a/chrome/renderer/worker_content_settings_client.h
+++ b/chrome/renderer/worker_content_settings_client.h
@@ -38,6 +38,7 @@ class WorkerContentSettingsClient : public blink::WebContentSettingsClient {
   bool AllowRunningInsecureContent(bool allowed_per_settings,
                                    const blink::WebURL& url) override;
   bool ShouldAutoupgradeMixedContent() override;
+  base::Token SumoFarblingToken() override;
 
  private:
   explicit WorkerContentSettingsClient(
@@ -50,6 +51,8 @@ class WorkerContentSettingsClient : public blink::WebContentSettingsClient {
   net::SiteForCookies site_for_cookies_;
   url::Origin top_frame_origin_;
   bool allow_running_insecure_content_ = false;
+  // Sumo Shields: the creating frame's fingerprinting seed (zero = off).
+  base::Token sumo_farbling_token_;
   const blink::LocalFrameToken frame_token_;
   std::unique_ptr<RendererContentSettingRules> content_setting_rules_;
 
