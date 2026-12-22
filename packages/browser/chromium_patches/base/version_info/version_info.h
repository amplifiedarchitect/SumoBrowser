diff --git a/base/version_info/version_info.h b/base/version_info/version_info.h
index 3d83451f3ac8a16b93bec51f2df2d0fc54222006..7ef29df5e06eec7b100c0ac3f0e6551b554a822f 100644
--- a/base/version_info/version_info.h
+++ b/base/version_info/version_info.h
@@ -34,6 +34,11 @@ constexpr std::string_view GetVersionNumber() {
 }
 #endif
 
+// Returns the Sumo version number, e.g. "0.30.0.0".
+constexpr std::string_view GetSumoVersionNumber() {
+  return SUMO_VERSION;
+}
+
 // Returns the major component (aka the milestone) of the version as an int,
 // e.g. 6 when the version is "6.0.490.1".
 int GetMajorVersionNumberAsInt();
