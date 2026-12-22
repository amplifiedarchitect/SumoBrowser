diff --git a/chrome/common/importer/mock_importer_bridge.h b/chrome/common/importer/mock_importer_bridge.h
index 9d91eac580b2f7ba8e5cf4cc7da2c978c54b28cf..65e92246c8866844bb2f94b80cf06309132e2dda 100644
--- a/chrome/common/importer/mock_importer_bridge.h
+++ b/chrome/common/importer/mock_importer_bridge.h
@@ -10,6 +10,7 @@
 
 #include "chrome/common/importer/importer_autofill_form_data_entry.h"
 #include "chrome/common/importer/importer_bridge.h"
+#include "chrome/utility/importer/sumo/chrome_cookie_importer.h"
 #include "components/user_data_importer/common/imported_bookmark_entry.h"
 #include "testing/gmock/include/gmock/gmock.h"
 
@@ -33,6 +34,8 @@ class MockImporterBridge : public ImporterBridge {
                void(const user_data_importer::ImportedPasswordForm&));
   MOCK_METHOD1(SetAutofillFormData,
                void(const std::vector<ImporterAutofillFormDataEntry>&));
+  MOCK_METHOD1(SetCookie, void(const sumo_importer::ImportedCookieEntry&));
+  MOCK_METHOD1(SetExtensions, void(const std::vector<std::string>&));
   MOCK_METHOD0(NotifyStarted, void());
   MOCK_METHOD1(NotifyItemStarted, void(user_data_importer::ImportItem));
   MOCK_METHOD1(NotifyItemEnded, void(user_data_importer::ImportItem));
