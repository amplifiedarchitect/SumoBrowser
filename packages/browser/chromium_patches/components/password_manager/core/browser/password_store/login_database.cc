diff --git a/components/password_manager/core/browser/password_store/login_database.cc b/components/password_manager/core/browser/password_store/login_database.cc
index 67e1b794cba07f7789cb22fa5adf967c4673a813..8f87aaded858288a945417c1aba77e088c9b7352 100644
--- a/components/password_manager/core/browser/password_store/login_database.cc
+++ b/components/password_manager/core/browser/password_store/login_database.cc
@@ -1795,7 +1795,8 @@ StoredCredential LoginDatabase::GetFormWithoutPasswordFromStatement(
 
 bool LoginDatabase::GetLogins(const PasswordFormDigest& form,
                               bool should_PSL_matching_apply,
-                              std::vector<StoredCredential>* credentials) {
+                              std::vector<StoredCredential>* credentials,
+                              bool strict) {
   TRACE_EVENT0("passwords", "LoginDatabase::GetLogins");
   CHECK(credentials);
   credentials->clear();
@@ -1840,7 +1841,9 @@ bool LoginDatabase::GetLogins(const PasswordFormDigest& form,
       &s, should_PSL_matching_apply || should_federated_apply ? &form : nullptr,
       credentials);
   if (result != FormRetrievalResult::kSuccess &&
-      result != FormRetrievalResult::kEncryptionServiceFailureWithPartialData) {
+      (strict ||
+       result !=
+           FormRetrievalResult::kEncryptionServiceFailureWithPartialData)) {
     credentials->clear();
     return false;
   }
