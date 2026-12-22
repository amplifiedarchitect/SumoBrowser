diff --git a/chrome/browser/ui/webui/new_tab_footer/new_tab_footer_ui.cc b/chrome/browser/ui/webui/new_tab_footer/new_tab_footer_ui.cc
index eaaa1c62c9787074de8ba415ac58b303debc1914..a0d2e61e9ffa37a99581f830c609875331d59b77 100644
--- a/chrome/browser/ui/webui/new_tab_footer/new_tab_footer_ui.cc
+++ b/chrome/browser/ui/webui/new_tab_footer/new_tab_footer_ui.cc
@@ -84,7 +84,7 @@ NewTabFooterUI::~NewTabFooterUI() = default;
 
 // static
 void NewTabFooterUI::RegisterProfilePrefs(PrefRegistrySimple* registry) {
-  registry->RegisterBooleanPref(prefs::kNtpFooterVisible, true);
+  registry->RegisterBooleanPref(prefs::kNtpFooterVisible, false);
 }
 
 void NewTabFooterUI::BindInterface(
