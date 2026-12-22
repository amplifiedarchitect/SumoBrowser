diff --git a/chrome/browser/ui/views/promos/ios_promo_constants.h b/chrome/browser/ui/views/promos/ios_promo_constants.h
index 2074d585b3e1ed26cbf69b5b2a76670535cf6af0..48d83799bc6831b4d45fdfe5c102f1bfa55cce5f 100644
--- a/chrome/browser/ui/views/promos/ios_promo_constants.h
+++ b/chrome/browser/ui/views/promos/ios_promo_constants.h
@@ -11,49 +11,32 @@
 
 namespace IOSPromoConstants {
 
-// iOS promo QR code URLs.
+// iOS promo QR code URLs. Sumo: every one is Sumo's phone page, with no
+// campaign tags (the bubble is off unless its own switch is on).
 inline constexpr char kIOSPromoPasswordBubbleQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-passwords&android-campaign=desktop-chr-"
-    "passwords";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoAddressBubbleQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-address&android-campaign=desktop-chr-address";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoPaymentBubbleQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-payment&android-campaign=desktop-chr-payment";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoLensBubbleQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-lens-1&android-campaign=desktop-chr-lens-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoESBBubbleQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-esb-1&android-campaign=desktop-chr-esb-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoTabGroupsQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-tab-groups-1&android-campaign=desktop-chr-tab-"
-    "groups-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoPriceTrackingQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-price-track-1&android-campaign=desktop-chr-"
-    "price-track-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoSafetyQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-safety-1&android-campaign=desktop-chr-safety-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoBestOfGoogleQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-best-of-google-1&android-campaign=desktop-chr-"
-    "best-of-google-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoAIQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-ai-1&android-campaign=desktop-chr-ai-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoYourChromeQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-your-chrome-1&android-campaign=desktop-chr-your-"
-    "chrome-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 inline constexpr char kIOSPromoShoppingQRCodeURL[] =
-    "https://www.google.com/chrome/go-mobile/"
-    "?ios-campaign=desktop-chr-shopping-1&android-campaign=desktop-chr-"
-    "shopping-1";
+    "https://amplifiedarchitect.com/sumo/mobile";
 
 // Size of the image view (QR code or otherwise) in the promos.
 inline constexpr int kImageSize = 80;
