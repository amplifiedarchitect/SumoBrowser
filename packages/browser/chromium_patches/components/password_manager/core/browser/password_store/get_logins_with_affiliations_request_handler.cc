diff --git a/components/password_manager/core/browser/password_store/get_logins_with_affiliations_request_handler.cc b/components/password_manager/core/browser/password_store/get_logins_with_affiliations_request_handler.cc
index 87ca5a2c897fded87071df88dd684b8c5995efa6..d94eb7343777857412bcc58302e15f2cffb13dff 100644
--- a/components/password_manager/core/browser/password_store/get_logins_with_affiliations_request_handler.cc
+++ b/components/password_manager/core/browser/password_store/get_logins_with_affiliations_request_handler.cc
@@ -113,9 +113,11 @@ void TrimUsernameOnlyCredentials(std::vector<StoredCredential>& credentials) {
 class GetLoginsHelper : public base::RefCounted<GetLoginsHelper> {
  public:
   GetLoginsHelper(PasswordFormDigest requested_digest,
-                  PasswordStoreBackend* backend)
+                  PasswordStoreBackend* backend,
+                  bool strict)
       : requested_digest_(std::move(requested_digest)),
-        backend_(backend->AsWeakPtr()) {}
+        backend_(backend->AsWeakPtr()),
+        strict_(strict) {}
 
   void Init(AffiliatedMatchHelper* affiliated_match_helper,
             LoginsOrErrorReply callback);
@@ -147,6 +149,17 @@ class GetLoginsHelper : public base::RefCounted<GetLoginsHelper> {
   MergeResults(std::vector<base::expected<std::vector<StoredCredential>,
                                           PasswordStoreBackendError>> results);
 
+  void FillMatchingLogins(BackendLoginsOrErrorReply callback,
+                          bool include_psl,
+                          const std::vector<PasswordFormDigest>& forms) {
+    if (strict_) {
+      backend_->FillMatchingLoginsStrictAsync(std::move(callback), include_psl,
+                                              forms);
+    } else {
+      backend_->FillMatchingLoginsAsync(std::move(callback), include_psl,
+                                        forms);
+    }
+  }
   const PasswordFormDigest requested_digest_;
 
   // All the affiliations for 'requested_digest_'.
@@ -158,6 +171,7 @@ class GetLoginsHelper : public base::RefCounted<GetLoginsHelper> {
   GURL change_password_url_;
 
   base::WeakPtr<PasswordStoreBackend> backend_;
+  const bool strict_;
 };
 
 void GetLoginsHelper::Init(AffiliatedMatchHelper* affiliated_match_helper,
@@ -165,7 +179,7 @@ void GetLoginsHelper::Init(AffiliatedMatchHelper* affiliated_match_helper,
   if (!affiliated_match_helper) {
     // If |affiliated_match_helper| is unavailable return only exact and PSL
     // matches.
-    backend_->FillMatchingLoginsAsync(
+    FillMatchingLogins(
         base::BindOnce(&ProcessExactAndPSLForms, requested_digest_,
                        base::flat_set<std::string>())
             .Then(std::move(callback)),
@@ -202,11 +216,10 @@ void GetLoginsHelper::OnPSLExtensionsReceived(
   if (!backend_) {
     return;
   }
-  backend_->FillMatchingLoginsAsync(
-      base::BindOnce(&ProcessExactAndPSLForms, requested_digest_,
-                     psl_extensions)
-          .Then(std::move(forms_received_callback)),
-      FormSupportsPSL(requested_digest_), {requested_digest_});
+  FillMatchingLogins(base::BindOnce(&ProcessExactAndPSLForms, requested_digest_,
+                                    psl_extensions)
+                         .Then(std::move(forms_received_callback)),
+                     FormSupportsPSL(requested_digest_), {requested_digest_});
 }
 
 void GetLoginsHelper::HandleAffiliationsAndGroupsReceived(
@@ -248,8 +261,8 @@ void GetLoginsHelper::HandleAffiliationsAndGroupsReceived(
                                       GURL(realm));
     }
   }
-  backend_->FillMatchingLoginsAsync(forms_received_callback,
-                                    /*include_psl=*/false, digests_to_request);
+  FillMatchingLogins(forms_received_callback,
+                     /*include_psl=*/false, digests_to_request);
 }
 
 base::expected<std::vector<StoredCredential>, PasswordStoreBackendError>
@@ -311,9 +324,10 @@ void GetLoginsWithAffiliationsRequestHandler(
     PasswordFormDigest form,
     PasswordStoreBackend* backend,
     AffiliatedMatchHelper* affiliated_match_helper,
-    LoginsOrErrorReply callback) {
+    LoginsOrErrorReply callback,
+    bool strict) {
   scoped_refptr<GetLoginsHelper> request_handler =
-      base::MakeRefCounted<GetLoginsHelper>(std::move(form), backend);
+      base::MakeRefCounted<GetLoginsHelper>(std::move(form), backend, strict);
   request_handler->Init(affiliated_match_helper, std::move(callback));
 }
 
