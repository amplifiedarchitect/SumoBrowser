diff --git a/chrome/browser/ui/views/profiles/avatar_toolbar_button_state_manager.cc b/chrome/browser/ui/views/profiles/avatar_toolbar_button_state_manager.cc
index d71c82ef0b84ad01d5d1bee86b206421798e3b14..3eab35c4f88db3944d414b7dad938ffe890e3c8e 100644
--- a/chrome/browser/ui/views/profiles/avatar_toolbar_button_state_manager.cc
+++ b/chrome/browser/ui/views/profiles/avatar_toolbar_button_state_manager.cc
@@ -4,6 +4,8 @@
 
 #include "chrome/browser/ui/views/profiles/avatar_toolbar_button_state_manager.h"
 
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
+
 #include <optional>
 
 #include "base/auto_reset.h"
@@ -317,8 +319,17 @@ class IncognitoStateProvider : public PrivateBaseStateProvider {
 
   ~IncognitoStateProvider() override = default;
 
+  // Sumo: Tor windows are Incognito-like profiles named "Tor::..."
+  // (chrome/browser/sumo_tor/sumo_tor_profile.h).
+  bool IsSumoTor() const {
+    return sumo_tor::IsTorProfile(&profile());
+  }
+
   // StateProvider:
   std::u16string GetText() const override {
+    if (IsSumoTor()) {
+      return u"Tor";
+    }
     return l10n_util::GetPluralStringFUTF16(
         IDS_AVATAR_BUTTON_INCOGNITO,
         static_cast<int>(ProfileBrowserCollection::GetForProfile(&profile())
@@ -340,6 +351,11 @@ class IncognitoStateProvider : public PrivateBaseStateProvider {
       int icon_size,
       SkColor icon_color,
       const ui::ColorProvider& /*color_provider*/) const override {
+    if (IsSumoTor()) {
+      return {ui::ImageModel::FromVectorIcon(kSumoTorIcon, icon_color,
+                                             icon_size),
+              AvatarIconType::kNonPlaceholder};
+    }
     return {ui::ImageModel::FromVectorIcon(features::IsRoundedIconsEnabled()
                                                ? kIncognitoIcon
                                                : kIncognitoRefreshMenuOldIcon,
@@ -348,6 +364,9 @@ class IncognitoStateProvider : public PrivateBaseStateProvider {
   }
 
   std::u16string GetAvatarTooltipText() const override {
+    if (IsSumoTor()) {
+      return u"Tor window: pages go through the Tor network";
+    }
     return l10n_util::GetStringUTF16(IDS_AVATAR_BUTTON_INCOGNITO_TOOLTIP);
   }
 
@@ -2472,11 +2491,13 @@ void AvatarToolbarButtonStateManager::CreateStatesAndListeners(
             /*state_observer=*/this);
 
 #if BUILDFLAG(ENABLE_DICE_SUPPORT)
-    RegisterObserver(static_cast<Observer*>(
-        &PromoStateProviderCoordinator::GetOrCreateForProfile(*profile)));
-    states_[ButtonState::kPromo] =
-        std::make_unique<PromoStateProvider>(browser,
-                                             /*state_observer=*/this);
+    if (AccountConsistencyModeManager::IsDiceEnabledForProfile(profile)) {
+      RegisterObserver(static_cast<Observer*>(
+          &PromoStateProviderCoordinator::GetOrCreateForProfile(*profile)));
+      states_[ButtonState::kPromo] =
+          std::make_unique<PromoStateProvider>(browser,
+                                               /*state_observer=*/this);
+    }
 
     // Contains both Work and School.
     states_[ButtonState::kManagement] =
