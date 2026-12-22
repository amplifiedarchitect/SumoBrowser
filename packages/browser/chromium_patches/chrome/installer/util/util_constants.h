diff --git a/chrome/installer/util/util_constants.h b/chrome/installer/util/util_constants.h
index 812a305f4094ebb8d2f70e080ee30cdda4fef1d3..cd4a10f820a6b87deadc7cee1582676a0df2e713 100644
--- a/chrome/installer/util/util_constants.h
+++ b/chrome/installer/util/util_constants.h
@@ -356,6 +356,9 @@ inline constexpr char kSelfDestruct[] = "self-destruct";
 // Show the embedded EULA dialog.
 inline constexpr char kShowEula[] = "show-eula";
 
+// Suppress the interactive install UI and first-install browser launch.
+inline constexpr char kSilent[] = "silent";
+
 // Saves the specified device management token to the registry.
 inline constexpr char kStoreDMToken[] = "store-dmtoken";
 
@@ -393,7 +396,7 @@ inline constexpr char kGoogleUpdateIsMachineEnvVar[] = "GoogleUpdateIsMachine";
 // Active Setup.
 inline constexpr wchar_t kActiveSetupExe[] = L"chrmstp.exe";
 inline constexpr wchar_t kChromeDll[] = L"chrome.dll";
-inline constexpr wchar_t kChromeExe[] = L"chrome.exe";
+inline constexpr wchar_t kChromeExe[] = L"sumo.exe";
 inline constexpr wchar_t kChromeNewExe[] = L"new_chrome.exe";
 inline constexpr wchar_t kChromeOldExe[] = L"old_chrome.exe";
 inline constexpr wchar_t kChromeProxyExe[] = L"chrome_proxy.exe";
