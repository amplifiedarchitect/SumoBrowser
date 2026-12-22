diff --git a/chrome/browser/signin/signin_promo_util.cc b/chrome/browser/signin/signin_promo_util.cc
index c0b1e601f20e65a43f466fe3fffb1a47130c8ba3..06258da879212e499ed1c7ff1be1f53106b5dd51 100644
--- a/chrome/browser/signin/signin_promo_util.cc
+++ b/chrome/browser/signin/signin_promo_util.cc
@@ -1193,8 +1193,8 @@ GaiaId AvatarButtonPromoManager::RecordPromoUsed(
 }
 
 bool AvatarButtonPromoManager::ArePromotionsEnabled() const {
-  PrefService* local_state = g_browser_process->local_state();
-  return local_state && local_state->GetBoolean(prefs::kPromotionsEnabled);
+  // Sumo: Google's promotions are removed.
+  return false;
 }
 
 bool AvatarButtonPromoManager::IsSigninStateAlignedWithPromoType(
