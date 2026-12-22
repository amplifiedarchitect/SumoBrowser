diff --git a/components/password_manager/core/browser/password_store/password_store_built_in_backend.h b/components/password_manager/core/browser/password_store/password_store_built_in_backend.h
index 747c8eda8bbc37f2e9f3c6f6053de58c45e8bfac..72adb46be618b77bb4f5973ae3eca608d526a0c6 100644
--- a/components/password_manager/core/browser/password_store/password_store_built_in_backend.h
+++ b/components/password_manager/core/browser/password_store/password_store_built_in_backend.h
@@ -77,6 +77,17 @@ class PasswordStoreBuiltInBackend : public PasswordStoreBackend,
   void Shutdown(base::OnceClosure shutdown_completed) override;
   ActionableError GetError() override;
   void GetAllLoginsAsync(BackendLoginsOrErrorReply callback) override;
+  void GetAllLoginsStrictAsync(BackendLoginsOrErrorReply callback) override;
+  void FillMatchingLoginsStrictAsync(
+      BackendLoginsOrErrorReply callback,
+      bool include_psl,
+      const std::vector<PasswordFormDigest>& forms) override;
+  void GetGroupedMatchingLoginsStrictAsync(
+      const PasswordFormDigest& form,
+      BackendLoginsOrErrorReply callback) override;
+  void AddLoginIfAbsentAsync(
+      StoredCredential cred,
+      base::OnceCallback<void(PasswordStoreAddResult)> callback) override;
   void GetAllLoginsWithAffiliationAndBrandingAsync(
       BackendLoginsOrErrorReply callback) override;
   void GetAutofillableLoginsAsync(BackendLoginsOrErrorReply callback) override;
