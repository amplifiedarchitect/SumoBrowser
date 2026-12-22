diff --git a/components/optimization_guide/core/feature_registry/enterprise_policy_registry.cc b/components/optimization_guide/core/feature_registry/enterprise_policy_registry.cc
index 69add19641c0e0f50c93117829bf8cacacd1c190..41a2903186add4234a057e33565a4aacb20d8a9b 100644
--- a/components/optimization_guide/core/feature_registry/enterprise_policy_registry.cc
+++ b/components/optimization_guide/core/feature_registry/enterprise_policy_registry.cc
@@ -52,8 +52,10 @@ EnterprisePolicyPref EnterprisePolicyRegistry::Register(std::string_view name) {
 void EnterprisePolicyRegistry::RegisterProfilePrefs(
     PrefRegistrySimple* registry) {
   for (const EnterprisePolicyPref& policy : enterprise_policies_) {
+    // Sumo: Google's GenAI features are off by default (the user can turn one
+    // on where its settings page offers it); upstream defaults to kAllow.
     registry->RegisterIntegerPref(
-        policy.name(), static_cast<int>(EnterprisePolicyValue::kAllow),
+        policy.name(), static_cast<int>(EnterprisePolicyValue::kDisable),
         PrefRegistry::LOSSY_PREF);
   }
   // From that point on, it's too late to modify the registry as the prefs
