diff --git a/chrome/browser/about_flags.cc b/chrome/browser/about_flags.cc
index d5a0ff724447591ad18c5975be63d46253580a80..5a5c15b0e90b8ee57cb811c154f47c15986dfd05 100644
--- a/chrome/browser/about_flags.cc
+++ b/chrome/browser/about_flags.cc
@@ -10972,6 +10972,17 @@ const FeatureEntry kFeatureEntries[] = {
      FEATURE_VALUE_TYPE(display::features::kFastDrmMasterDrop)},
 #endif  // BUILDFLAG(IS_CHROMEOS)
 
+#if !BUILDFLAG(IS_ANDROID)
+    {"enable-sumo-alpha-features",
+     flag_descriptions::kSumoAlphaFeaturesName,
+     flag_descriptions::kSumoAlphaFeaturesDescription, kOsDesktop,
+     FEATURE_VALUE_TYPE(features::kSumoAlphaFeatures)},
+
+    {"enable-sumo-keyboard-shortcuts",
+     flag_descriptions::kSumoKeyboardShortcutsName,
+     flag_descriptions::kSumoKeyboardShortcutsDescription, kOsDesktop,
+     FEATURE_VALUE_TYPE(features::kSumoKeyboardShortcuts)},
+#endif
 #if BUILDFLAG(IS_ANDROID) || BUILDFLAG(IS_LINUX)
     {"automatic-usb-detach", flag_descriptions::kAutomaticUsbDetachName,
      flag_descriptions::kAutomaticUsbDetachDescription, kOsAndroid | kOsLinux,
