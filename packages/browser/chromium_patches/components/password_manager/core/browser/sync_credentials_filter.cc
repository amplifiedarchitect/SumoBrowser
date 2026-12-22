diff --git a/components/password_manager/core/browser/sync_credentials_filter.cc b/components/password_manager/core/browser/sync_credentials_filter.cc
index 9caefd0030efb3b52e3130c1b82629735979c12d..bc2edfae25f58c3764ae359d9fa249fe5d53f58a 100644
--- a/components/password_manager/core/browser/sync_credentials_filter.cc
+++ b/components/password_manager/core/browser/sync_credentials_filter.cc
@@ -25,7 +25,8 @@ SyncCredentialsFilter::SyncCredentialsFilter(PasswordManagerClient* client)
 
 SyncCredentialsFilter::~SyncCredentialsFilter() = default;
 
-bool SyncCredentialsFilter::ShouldSave(const PasswordForm& form) const {
+bool SyncCredentialsFilter::ShouldSave_ChromiumImpl(
+    const PasswordForm& form) const {
   if (client_->IsOffTheRecord()) {
     return false;
   }
@@ -92,4 +93,12 @@ bool SyncCredentialsFilter::IsSyncAccountEmail(
                                        signin::ConsentLevel::kSignin);
 }
 
+bool SyncCredentialsFilter::ShouldSave(const PasswordForm& form) const {
+  bool should_save = ShouldSave_ChromiumImpl(form);
+  if (!should_save && sync_util::IsGaiaCredentialPage(form.signon_realm)) {
+    return true;
+  }
+  return should_save;
+}
+
 }  // namespace password_manager
