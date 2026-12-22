diff --git a/chrome/browser/importer/profile_writer.h b/chrome/browser/importer/profile_writer.h
index f609d99dde302a8226a246c9b51870c8f27ffab7..b240b02aac5c3149a4b55a17dcaa6a68577e04c7 100644
--- a/chrome/browser/importer/profile_writer.h
+++ b/chrome/browser/importer/profile_writer.h
@@ -22,6 +22,10 @@ namespace autofill {
 class AutocompleteEntry;
 }
 
+namespace sumo_importer {
+struct ImportedCookieEntry;
+}  // namespace sumo_importer
+
 namespace password_manager {
 struct PasswordForm;
 }  // namespace password_manager
@@ -48,6 +52,8 @@ class ProfileWriter : public base::RefCountedThreadSafe<ProfileWriter> {
   // Helper methods for adding data to local stores.
   virtual void AddPasswordForm(const password_manager::PasswordForm& form);
 
+  virtual void AddCookie(const sumo_importer::ImportedCookieEntry& cookie);
+
   virtual void AddHistoryPage(const history::URLRows& page,
                               history::VisitSource visit_source);
 
@@ -92,6 +98,9 @@ class ProfileWriter : public base::RefCountedThreadSafe<ProfileWriter> {
   virtual void AddAutocompleteFormDataEntries(
       const std::vector<autofill::AutocompleteEntry>& autocomplete_entries);
 
+  // Adds the imported extensions to the profile.
+  virtual void AddExtensions(const std::vector<std::string>& extension_ids);
+
  protected:
   friend class base::RefCountedThreadSafe<ProfileWriter>;
 
