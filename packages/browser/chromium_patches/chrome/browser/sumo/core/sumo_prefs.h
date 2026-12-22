diff --git a/chrome/browser/sumo/core/sumo_prefs.h b/chrome/browser/sumo/core/sumo_prefs.h
new file mode 100644
index 0000000000000000000000000000000000000000..e2d43bb7731683c77d22074320601dc8948a48fa
--- /dev/null
+++ b/chrome/browser/sumo/core/sumo_prefs.h
@@ -0,0 +1,131 @@
+// Copyright 2025 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_CORE_SUMO_PREFS_H_
+#define CHROME_BROWSER_SUMO_CORE_SUMO_PREFS_H_
+
+#include <string>
+
+#include "components/prefs/pref_service.h"
+#include "ui/actions/action_id.h"
+
+namespace user_prefs {
+class PrefRegistrySyncable;
+}  // namespace user_prefs
+
+namespace sumo {
+
+namespace prefs {
+
+// Toolbar visibility prefs
+// Boolean: Show LLM Chat in toolbar (default: true)
+inline constexpr char kShowLLMChat[] = "sumo.show_llm_chat";
+
+// Boolean: Show Assistant in toolbar (default: true)
+inline constexpr char kShowAssistant[] = "sumo.show_assistant";
+
+// Boolean: Show labels on Sumo toolbar actions (default: true)
+inline constexpr char kShowToolbarLabels[] = "sumo.show_toolbar_labels";
+
+// Boolean: Enable vertical tabs (default: true)
+inline constexpr char kVerticalTabsEnabled[] =
+    "sumo.vertical_tabs_enabled";
+
+// Boolean: Show saved tab groups in the bookmark bar (default: false).
+inline constexpr char kShowTabGroupsInBookmarkBar[] =
+    "sumo.show_tab_groups_in_bookmark_bar";
+
+// AI Provider prefs
+// JSON string containing the list of AI providers and configuration
+inline constexpr char kProviders[] = "sumo.providers";
+
+// JSON string containing custom AI providers for Sumo
+inline constexpr char kCustomProviders[] = "sumo.custom_providers";
+
+// String containing the default provider ID for Sumo
+inline constexpr char kDefaultProviderId[] = "sumo.default_provider_id";
+
+// Boolean: Focus NTP content instead of omnibox on new tab (default: true)
+inline constexpr char kNtpFocusContent[] = "sumo.ntp_focus_content";
+
+inline constexpr char kOnboardingCompleted[] = "sumo.onboarding_completed";
+
+// Local-only first-install records keyed by active product extension ID. An
+// empty record is eligible; discovery adds the bundled version, then READY adds
+// a fixed deadline. Expiry marks the record released until that bundled version
+// is replaced, covering installers that finish after the timer. Retaining the
+// user-set dictionary (even empty) prevents re-enrollment after expiry,
+// recovery, or a browser restart.
+inline constexpr char kExtensionInstallGrace[] =
+    "sumo.extension_install_grace";
+
+// Boolean: Automation-driven tabs never pull the user's attention. A tab counts
+// as automation-driven while a DevTools client is attached to it, which is
+// every tab a CDP client acts on. With the pref on such
+// a tab cannot switch the user's active tab or raise the window, and tabs or
+// popups its pages open land in the background. Gates live in
+// Browser::ActivateContents, Browser::AddNewContents and the DevTools
+// BrowserHandler. Default: false.
+inline constexpr char kAutomationNeverStealsFocus[] =
+    "sumo.automation_never_steals_focus";
+// Boolean: Enable Sumo Shields ad/tracker blocking (default: true)
+inline constexpr char kShieldsEnabled[] = "sumo.shields_enabled";
+
+}  // namespace prefs
+
+// Registers Sumo profile preferences.
+void RegisterProfilePrefs(user_prefs::PrefRegistrySyncable* registry);
+
+// Check if LLM Chat should be shown in toolbar.
+bool ShouldShowLLMChat(PrefService* pref_service);
+
+// Check if Assistant should be shown in toolbar.
+bool ShouldShowAssistant(PrefService* pref_service);
+
+// Check if toolbar labels should be shown for Sumo actions.
+bool ShouldShowToolbarLabels(PrefService* pref_service);
+
+// Check if vertical tabs should be enabled.
+bool IsVerticalTabsEnabled(PrefService* pref_service);
+
+// Check if saved tab groups should be shown in the bookmark bar.
+bool ShouldShowTabGroupsInBookmarkBar(PrefService* pref_service);
+
+// Syncs the Sumo vertical tabs pref to the upstream Chrome pref.
+// Call this early (e.g. during controller init) so the upstream pref
+// reflects Sumo's default.
+void SyncVerticalTabsPref(PrefService* pref_service);
+
+// Applies the Sumo saved tab groups bookmark bar pref to the upstream
+// Chrome pref.
+void ApplyShowTabGroupsInBookmarkBarPref(PrefService* pref_service);
+
+// Syncs the Sumo saved tab groups bookmark bar pref to the upstream Chrome
+// pref only while the upstream pref is still at its default value.
+void SyncShowTabGroupsInBookmarkBarPref(PrefService* pref_service);
+
+// Sets the default Sumo theme (blue tonal spot) on first run
+// when the user hasn't customized the theme yet.
+void SyncDefaultTheme(PrefService* pref_service);
+
+// Check if a toolbar action should be shown based on its visibility pref.
+// Returns true if:
+//   - Action has no visibility pref
+//   - Action's visibility pref is true
+// Returns false if action's visibility pref is false.
+bool ShouldShowToolbarAction(actions::ActionId id, PrefService* pref_service);
+
+// Check if NTP content should receive focus instead of the omnibox.
+bool IsNtpFocusContentEnabled(PrefService* pref_service);
+
+// Check if automation-driven tabs must never steal focus. Callers decide per
+// tab by combining this with content::DevToolsAgentHost::IsDebuggerAttached().
+bool AutomationNeverStealsFocus(PrefService* pref_service);
+
+// Get the visibility pref key for an action, or nullptr if none exists.
+const char* GetVisibilityPrefForAction(actions::ActionId id);
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_CORE_SUMO_PREFS_H_
