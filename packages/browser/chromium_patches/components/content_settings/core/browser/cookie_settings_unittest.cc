diff --git a/components/content_settings/core/browser/cookie_settings_unittest.cc b/components/content_settings/core/browser/cookie_settings_unittest.cc
index 1055f83d8cfd3589953116cda39b246033275a1a..1f394925fe5dbe014146bbe20cb02cb045587c73 100644
--- a/components/content_settings/core/browser/cookie_settings_unittest.cc
+++ b/components/content_settings/core/browser/cookie_settings_unittest.cc
@@ -555,6 +555,8 @@ TEST_P(CookieSettingsTestP, CookiesBlockThirdParty) {
 }
 
 TEST_F(CookieSettingsTest, CookiesControlsDefault) {
+  EXPECT_EQ(static_cast<int>(CookieControlsMode::kIncognitoOnly),
+            prefs_.GetInteger(prefs::kCookieControlsMode));
   EXPECT_TRUE(cookie_settings_->IsFullCookieAccessAllowed(
       kBlockedSite, kFirstPartySiteForCookies,
       /*top_frame_origin=*/std::nullopt, net::CookieSettingOverrides(),
