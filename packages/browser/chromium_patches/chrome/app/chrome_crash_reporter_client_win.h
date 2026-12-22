diff --git a/chrome/app/chrome_crash_reporter_client_win.h b/chrome/app/chrome_crash_reporter_client_win.h
index c44b3043039422be5b9138174bc2b858df7f2015..b6b4dd23227b1cb49beab7f8f8110b9f3a081385 100644
--- a/chrome/app/chrome_crash_reporter_client_win.h
+++ b/chrome/app/chrome_crash_reporter_client_win.h
@@ -61,6 +61,8 @@ class ChromeCrashReporterClient : public crash_reporter::CrashReporterClient {
   bool WriteUserStreamData(uint32_t user_stream_type,
                            base::span<const uint8_t> data) override;
 
+  std::string GetUploadUrl() override;
+
   std::wstring GetWerRuntimeExceptionModule() override;
 
  private:
