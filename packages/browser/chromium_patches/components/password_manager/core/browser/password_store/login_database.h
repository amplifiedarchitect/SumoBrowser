diff --git a/components/password_manager/core/browser/password_store/login_database.h b/components/password_manager/core/browser/password_store/login_database.h
index ad2b18b90e5be4399ddb745278bdf6016d7352ae..c6e7e3e5ff73c129d5a75fcbb3a7f4e86405d5e5 100644
--- a/components/password_manager/core/browser/password_store/login_database.h
+++ b/components/password_manager/core/browser/password_store/login_database.h
@@ -138,9 +138,12 @@ class LoginDatabase : public EncryptDecryptInterface {
   // and federated credentials.
   // |should_PSL_matching_apply| controls if the PSL matches are included or
   // only the exact matches.
+  // strict rejects partial decryption results; the default preserves the UI's
+  // existing ability to offer other readable passwords.
   [[nodiscard]] bool GetLogins(const PasswordFormDigest& form,
                                bool should_PSL_matching_apply,
-                               std::vector<StoredCredential>* credentials);
+                               std::vector<StoredCredential>* credentials,
+                               bool strict = false);
 
   // Gets all logins created from |begin| onwards (inclusive) and before |end|.
   // You may use a null Time value to do an unbounded search in either
