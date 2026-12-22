diff --git a/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler_unittest.cc b/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler_unittest.cc
index 83f03e16b5a4d4068c63621e9fe363998b973256..550a1c6bfd52bacde483b3e5f068ad9d359753eb 100644
--- a/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler_unittest.cc
+++ b/chrome/browser/ui/webui/side_panel/customize_chrome/customize_toolbar/customize_toolbar_handler_unittest.cc
@@ -227,7 +227,7 @@ TEST_F(CustomizeToolbarHandlerTest, PinForward) {
 }
 
 TEST_F(CustomizeToolbarHandlerTest, PinSplitTab) {
-  ASSERT_FALSE(profile()->GetPrefs()->GetBoolean(prefs::kPinSplitTabButton));
+  ASSERT_TRUE(profile()->GetPrefs()->GetBoolean(prefs::kPinSplitTabButton));
 
   handler().PinAction(side_panel::customize_chrome::mojom::ActionId::kSplitTab,
                       false);
