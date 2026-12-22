diff --git a/components/password_manager/core/browser/sync_credentials_filter.h b/components/password_manager/core/browser/sync_credentials_filter.h
index 2df2b867652d389b1f84575171669d239b0b4e89..abe088ca48a0b0dba992435af5ed8b2a62a7d106 100644
--- a/components/password_manager/core/browser/sync_credentials_filter.h
+++ b/components/password_manager/core/browser/sync_credentials_filter.h
@@ -29,6 +29,7 @@ class SyncCredentialsFilter : public CredentialsFilter {
   ~SyncCredentialsFilter() override;
 
   // CredentialsFilter
+  bool ShouldSave_ChromiumImpl(const PasswordForm& form) const;
   bool ShouldSave(const PasswordForm& form) const override;
   bool ShouldSaveGaiaPasswordHash(const PasswordForm& form) const override;
   bool ShouldSaveEnterprisePasswordHash(
