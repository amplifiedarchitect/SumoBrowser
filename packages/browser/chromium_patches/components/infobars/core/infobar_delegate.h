diff --git a/components/infobars/core/infobar_delegate.h b/components/infobars/core/infobar_delegate.h
index e932f20ff035edf1fdd51bf40f0c1070c6022774..d32bfadf73961ef8f157991a09edd4441ce4f97a 100644
--- a/components/infobars/core/infobar_delegate.h
+++ b/components/infobars/core/infobar_delegate.h
@@ -16,7 +16,6 @@
 class ConfirmInfoBarDelegate;
 class ThemeInstalledInfoBarDelegate;
 
-
 namespace translate {
 class TranslateInfoBarDelegate;
 }
@@ -219,6 +218,14 @@ class InfoBarDelegate {
     PASSWORD_SAVED_INFOBAR_DELEGATE_IOS = 139,
     CONTEXTUAL_CUE_INFOBAR_DELEGATE_IOS = 140,
     NON_MODAL_SIGNIN_PROMO_INFOBAR_DELEGATE_IOS = 141,
+    // Sumo: agent installation infobars.
+    SUMO_AGENT_INSTALLING_INFOBAR_DELEGATE = 140,
+    SUMO_EXTENSION_INFOBAR_DELEGATE = 141,
+    // Sumo: DRM unavailable while Google component updates are off.
+    SUMO_DRM_NOTICE_INFOBAR_DELEGATE = 142,
+    // Sumo: Tor window connection status; .onion offered in a Tor window.
+    SUMO_TOR_STATUS_INFOBAR_DELEGATE = 143,
+    SUMO_ONION_INFOBAR_DELEGATE = 144,
   };
   // LINT.ThenChange(//tools/metrics/histograms/metadata/browser/enums.xml:InfoBarIdentifier)
 
