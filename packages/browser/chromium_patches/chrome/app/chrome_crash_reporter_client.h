diff --git a/chrome/app/chrome_crash_reporter_client.h b/chrome/app/chrome_crash_reporter_client.h
index 59498022a83c6b70ed2db8adf5fd15bbee3c191c..b97c7b93069f8c4957393fad5dbdd4c53cc7f8fb 100644
--- a/chrome/app/chrome_crash_reporter_client.h
+++ b/chrome/app/chrome_crash_reporter_client.h
@@ -75,6 +75,8 @@ class ChromeCrashReporterClient : public crash_reporter::CrashReporterClient {
   bool WriteUserStreamData(uint32_t user_stream_type,
                            base::span<const uint8_t> data) override;
 
+  std::string GetUploadUrl() override;
+
  private:
   friend class base::NoDestructor<ChromeCrashReporterClient>;
 
