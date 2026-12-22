diff --git a/extensions/common/extension_features.cc b/extensions/common/extension_features.cc
index 1ff8349ab68f167a52d0c77d9c326b2b574a8850..c88797ee28eea7ce0708a4159a973c3641dc2ecb 100644
--- a/extensions/common/extension_features.cc
+++ b/extensions/common/extension_features.cc
@@ -206,8 +206,11 @@ BASE_FEATURE(kForceWebRequestProxyForTest, base::FEATURE_DISABLED_BY_DEFAULT);
 
 BASE_FEATURE(kInitialWebUIWithoutExtensions, base::FEATURE_DISABLED_BY_DEFAULT);
 
+// Sumo launches .exe native hosts directly so closing the browser does not
+// leave orphaned cmd.exe and host processes behind. The
+// NativeHostsExecutablesLaunchDirectly policy still overrides this default.
 BASE_FEATURE(kLaunchWindowsNativeHostsDirectly,
-             base::FEATURE_DISABLED_BY_DEFAULT);
+             base::FEATURE_ENABLED_BY_DEFAULT);
 
 BASE_FEATURE(kSafeBrowsingCrxAllowlistAutoDisable,
              base::FEATURE_DISABLED_BY_DEFAULT);
