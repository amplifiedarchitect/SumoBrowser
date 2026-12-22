diff --git a/components/sync/base/data_type.cc b/components/sync/base/data_type.cc
index 5a8e4a4814f9f3bb9d8a9c26284432df2bd9b659..2710a643d06a5712431a02839511f6a0ec8dd8fd 100644
--- a/components/sync/base/data_type.cc
+++ b/components/sync/base/data_type.cc
@@ -1501,7 +1501,7 @@ DataTypeSet HighPriorityUserTypes() {
   return types;
 }
 
-DataTypeSet LowPriorityUserTypes() {
+DataTypeSet LowPriorityUserTypes_ChromiumImpl() {
   static const DataTypeSet types = [] {
     DataTypeSet types;
     for (const auto& info : kDataTypeInfoTable) {
@@ -1572,7 +1572,7 @@ DataTypeSet TypesRequiringUnsyncedDataCheckOnSignout() {
   return types;
 }
 
-DataTypeSet EncryptableUserTypes() {
+DataTypeSet EncryptableUserTypes_ChromiumImpl() {
   DataTypeSet encryptable_user_types;
   for (const auto& info : kDataTypeInfoTable) {
     if (UserTypes().Has(info.type) &&
@@ -1795,4 +1795,31 @@ bool IsActOnceDataType(DataType data_type) {
   return data_type == HISTORY_DELETE_DIRECTIVES;
 }
 
+DataTypeSet EncryptableUserTypes() {
+  // Brave's sync chain is always in encrypt-everything mode, so subtract from
+  // every user type instead of following upstream's EncryptionPolicy. Its
+  // kNeverEncrypted rationales are written for a server that reads and writes
+  // the data, which Brave's never does, so a type upstream adds or switches to
+  // kNeverEncrypted stays encrypted here by default.
+  DataTypeSet encryptable_user_types =
+      base::Difference(UserTypes(), CommitOnlyTypes());
+  // Meant to be read by the server, which holds no key material.
+  // https://github.com/brave/go-sync/issues/178
+  encryptable_user_types.Remove(HISTORY_DELETE_DIRECTIVES);
+  return encryptable_user_types;
+}
+
+DataTypeSet LowPriorityUserTypes() {
+  auto low_priority_user_types = LowPriorityUserTypes_ChromiumImpl();
+  // Directives must be synced after history entities. If
+  // history delete directives are processed before retrieving history upon
+  // initial sync, relevant entries will not be deleted.
+  // This override must be reverted when
+  // https://github.com/brave/go-sync/issues/178 will be solved.
+  low_priority_user_types.Remove(HISTORY);
+  low_priority_user_types.Put(HISTORY_DELETE_DIRECTIVES);
+
+  return low_priority_user_types;
+}
+
 }  // namespace syncer
