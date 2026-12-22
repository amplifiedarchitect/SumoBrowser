diff --git a/chrome/browser/ui/webui/version/version_ui.cc b/chrome/browser/ui/webui/version/version_ui.cc
index d550d79b12f58df464d5918f35e3dc43f4a28888..1df2cef0f07d1ee1b41931c6c288bdb788e232a5 100644
--- a/chrome/browser/ui/webui/version/version_ui.cc
+++ b/chrome/browser/ui/webui/version/version_ui.cc
@@ -21,6 +21,7 @@
 #include "build/build_config.h"
 #include "chrome/browser/browser_process.h"
 #include "chrome/browser/profiles/profile.h"
+#include "chrome/browser/sumo_update/buildflags.h"
 #include "chrome/browser/ui/webui/version/version_handler.h"
 #include "chrome/common/channel_info.h"
 #include "chrome/common/url_constants.h"
@@ -73,6 +74,12 @@ using content::WebUIDataSource;
 
 namespace {
 
+// Sumo: a release (sumo_official_build) reads "(Official Build)", as a Chrome release does; Sumo's releases are
+// built without is_official_build (no ThinLTO), so version_info alone would call them "(Developer Build)".
+bool IsReleaseBuild() {
+  return version_info::IsOfficialBuild() || BUILDFLAG(SUMO_OFFICIAL_BUILD);
+}
+
 void CreateAndAddVersionUIDataSource(Profile* profile) {
   WebUIDataSource* html_source =
       WebUIDataSource::CreateAndAdd(profile, chrome::kChromeUIVersionHost);
@@ -240,7 +247,7 @@ scoped_refptr<base::RefCountedMemory> VersionUI::GetFaviconResourceBytes(
 // static
 void VersionUI::AddVersionDetailStrings(content::WebUIDataSource* html_source) {
   html_source->AddLocalizedString(version_ui::kOfficial,
-                                  version_info::IsOfficialBuild()
+                                  IsReleaseBuild()
                                       ? IDS_VERSION_UI_OFFICIAL
                                       : IDS_VERSION_UI_UNOFFICIAL);
   html_source->AddLocalizedString(version_ui::kVersionProcessorVariation,
@@ -342,7 +349,7 @@ std::u16string VersionUI::GetAnnotatedVersionStringForUi() {
       IDS_SETTINGS_ABOUT_PAGE_BROWSER_VERSION,
       base::UTF8ToUTF16(version_info::GetVersionNumber()),
       base::UTF8ToUTF16(GetVersionInformationalSuffix()),
-      l10n_util::GetStringUTF16(version_info::IsOfficialBuild()
+      l10n_util::GetStringUTF16(IsReleaseBuild()
                                     ? IDS_VERSION_UI_OFFICIAL
                                     : IDS_VERSION_UI_UNOFFICIAL),
       base::UTF8ToUTF16(GetProductModifier()),
