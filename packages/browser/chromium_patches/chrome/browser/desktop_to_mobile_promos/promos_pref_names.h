diff --git a/chrome/browser/desktop_to_mobile_promos/promos_pref_names.h b/chrome/browser/desktop_to_mobile_promos/promos_pref_names.h
index f336e0333df320bac98dd93c04aafa58b5b398d9..e8d3ef934c878a8b563c2d626b9cd44de6247e88 100644
--- a/chrome/browser/desktop_to_mobile_promos/promos_pref_names.h
+++ b/chrome/browser/desktop_to_mobile_promos/promos_pref_names.h
@@ -7,6 +7,10 @@
 
 namespace promos_prefs {
 
+// Sumo: the phone-app bubble's own switch (off by default, not synced). It
+// never shares Google's promotions switch, which Sumo removes.
+inline constexpr char kSumoMobilePromoEnabled[] = "sumo.mobile_promo.enabled";
+
 // Pref names for the "Desktop to iOS" promos where users are offered a QR code
 // on Desktop they can scan to download the mobile app.
 
