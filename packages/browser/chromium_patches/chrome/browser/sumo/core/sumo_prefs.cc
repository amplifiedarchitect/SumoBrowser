diff --git a/chrome/browser/sumo/core/sumo_prefs.cc b/chrome/browser/sumo/core/sumo_prefs.cc
new file mode 100644
index 0000000000000000000000000000000000000000..0a0982e109257178b882e8517e4d0438c0d25be8
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_prefs.cc
@@ -0,0 +1,152 @@
+// Copyright 2025 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#include "chrome/browser/sumo/core/sumo_prefs.h"
+
+#include "build/build_config.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/ui/actions/chrome_action_id.h"
+#include "chrome/common/pref_names.h"
+#include "components/bookmarks/common/bookmark_pref_names.h"
+#include "components/pref_registry/pref_registry_syncable.h"
+#include "third_party/skia/include/core/SkColor.h"
+#include "ui/base/mojom/themes.mojom.h"
+
+#if BUILDFLAG(IS_LINUX)
+#include "ui/color/system_theme.h"
+#endif
+
+namespace sumo {
+
+void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry) {
+  registry->RegisterBooleanPref(prefs::kShowLLMChat, true);
+  registry->RegisterBooleanPref(prefs::kShowAssistant, true);
+  registry->RegisterBooleanPref(prefs::kShowToolbarLabels, true);
+  registry->RegisterBooleanPref(prefs::kVerticalTabsEnabled, false);
+  registry->RegisterBooleanPref(prefs::kShowTabGroupsInBookmarkBar, false);
+
+  registry->RegisterStringPref(prefs::kProviders, "");
+  registry->RegisterStringPref(prefs::kCustomProviders, "[]");
+  registry->RegisterStringPref(prefs::kDefaultProviderId, "");
+
+  registry->RegisterBooleanPref(prefs::kNtpFocusContent, false);
+  registry->RegisterBooleanPref(prefs::kOnboardingCompleted, false);
+  registry->RegisterDictionaryPref(prefs::kExtensionInstallGrace);
+  // Stock focus behaviour unless the user turns it on.
+  registry->RegisterBooleanPref(prefs::kAutomationNeverStealsFocus, false);
+
+  // Sumo Shields ad/tracker blocking (on by default).
+  registry->RegisterBooleanPref(prefs::kShieldsEnabled, true);
+}
+
+bool ShouldShowLLMChat(PrefService* pref_service) {
+  return pref_service->GetBoolean(prefs::kShowLLMChat);
+}
+
+bool ShouldShowAssistant(PrefService* pref_service) {
+  return pref_service->GetBoolean(prefs::kShowAssistant);
+}
+
+bool ShouldShowToolbarLabels(PrefService* pref_service) {
+  return pref_service->GetBoolean(prefs::kShowToolbarLabels);
+}
+
+bool IsVerticalTabsEnabled(PrefService* pref_service) {
+  return pref_service->GetBoolean(prefs::kVerticalTabsEnabled);
+}
+
+bool ShouldShowTabGroupsInBookmarkBar(PrefService* pref_service) {
+  return pref_service->GetBoolean(prefs::kShowTabGroupsInBookmarkBar);
+}
+
+void SyncVerticalTabsPref(PrefService* pref_service) {
+#if !BUILDFLAG(IS_ANDROID)
+  const bool sumo_enabled =
+      pref_service->GetBoolean(prefs::kVerticalTabsEnabled);
+  const PrefService::Preference* upstream_pref =
+      pref_service->FindPreference(::prefs::kVerticalTabsEnabled);
+  if (upstream_pref && upstream_pref->IsDefaultValue()) {
+    pref_service->SetBoolean(::prefs::kVerticalTabsEnabled, sumo_enabled);
+  }
+#endif  // Chromium's vertical tabs are desktop-only.
+}
+
+void ApplyShowTabGroupsInBookmarkBarPref(PrefService* pref_service) {
+  pref_service->SetBoolean(bookmarks::prefs::kShowTabGroupsInBookmarkBar,
+                           ShouldShowTabGroupsInBookmarkBar(pref_service));
+}
+
+void SyncShowTabGroupsInBookmarkBarPref(PrefService* pref_service) {
+  const bool sumo_enabled = ShouldShowTabGroupsInBookmarkBar(pref_service);
+  const PrefService::Preference* upstream_pref = pref_service->FindPreference(
+      bookmarks::prefs::kShowTabGroupsInBookmarkBar);
+  if (upstream_pref && upstream_pref->IsDefaultValue() &&
+      pref_service->GetBoolean(bookmarks::prefs::kShowTabGroupsInBookmarkBar) !=
+          sumo_enabled) {
+    ApplyShowTabGroupsInBookmarkBarPref(pref_service);
+  }
+}
+
+namespace {
+
+// Picking GTK or Qt clears the user color, so a cleared color alone does not
+// mean the profile is still on the default theme.
+bool UsesSystemTheme(PrefService* pref_service) {
+#if BUILDFLAG(IS_LINUX)
+  const PrefService::Preference* system_theme_pref =
+      pref_service->FindPreference(::prefs::kSystemTheme);
+  return system_theme_pref && !system_theme_pref->IsDefaultValue() &&
+         system_theme_pref->GetValue()->GetInt() !=
+             static_cast<int>(ui::SystemTheme::kDefault);
+#else
+  return false;
+#endif
+}
+
+}  // namespace
+
+void SyncDefaultTheme(PrefService* pref_service) {
+  if (UsesSystemTheme(pref_service)) {
+    return;
+  }
+  const PrefService::Preference* user_color_pref =
+      pref_service->FindPreference(::prefs::kUserColor);
+  if (user_color_pref && user_color_pref->IsDefaultValue()) {
+    pref_service->SetInteger(::prefs::kUserColor,
+                             static_cast<int>(SkColorSetRGB(136, 136, 136)));
+    pref_service->SetString(::prefs::kCurrentThemeID, "user_color_theme_id");
+    pref_service->SetInteger(
+        ::prefs::kBrowserColorVariant,
+        static_cast<int>(ui::mojom::BrowserColorVariant::kNeutral));
+  }
+}
+
+bool IsNtpFocusContentEnabled(PrefService* pref_service) {
+  return pref_service->GetBoolean(prefs::kNtpFocusContent);
+}
+
+bool AutomationNeverStealsFocus(PrefService* pref_service) {
+  return pref_service->GetBoolean(prefs::kAutomationNeverStealsFocus);
+}
+
+const char* GetVisibilityPrefForAction(actions::ActionId id) {
+  switch (id) {
+    case kActionSidePanelShowThirdPartyLlm:
+      return prefs::kShowLLMChat;
+    case kActionSumoAgent:
+      return prefs::kShowAssistant;
+    default:
+      return nullptr;
+  }
+}
+
+bool ShouldShowToolbarAction(actions::ActionId id, PrefService* pref_service) {
+  const char* pref_key = GetVisibilityPrefForAction(id);
+  if (!pref_key) {
+    return true;
+  }
+  return pref_service->GetBoolean(pref_key);
+}
+
+}  // namespace sumo
