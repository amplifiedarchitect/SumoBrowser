// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_privacy/sumo_pref_defaults.h"

#include <string_view>
#include <utility>

#include "base/values.h"
#include "chrome/common/pref_names.h"
#include "components/content_settings/core/browser/cookie_settings.h"
#include "components/content_settings/core/common/pref_names.h"
#include "components/contextual_search/pref_names.h"
#include "components/lens/lens_overlay_permission_utils.h"
#include "components/metrics/metrics_pref_names.h"
#include "components/omnibox/browser/omnibox_pref_names.h"
#include "components/optimization_guide/core/feature_registry/feature_registration.h"
#include "components/optimization_guide/core/model_execution/on_device_prefs.h"
#include "components/policy/core/common/policy_pref_names.h"
#include "components/pref_registry/pref_registry_syncable.h"
#include "components/prefs/pref_registry_simple.h"
#include "components/prefs/pref_store.h"
#include "components/safe_browsing/core/common/safe_browsing_prefs.h"
#include "components/translate/core/browser/translate_pref_names.h"
#include "extensions/buildflags/buildflags.h"

#if BUILDFLAG(ENABLE_EXTENSIONS_CORE)
#include "extensions/browser/pref_names.h"
#endif

namespace sumo_privacy {

namespace {

// Sets a default only for a pref that is registered: some are behind build
// flags (Lens, DevTools), and a Chromium update can drop one.
void SetDefaultIfRegistered(PrefRegistry* registry,
                            std::string_view name,
                            base::Value value) {
  if (registry->defaults()->GetValue(name, nullptr)) {
    registry->SetDefaultPrefValue(name, std::move(value));
  }
}

// Google's AI features, off by default through the settings their enterprise
// policies control (values from those policies: 1 = Disabled, or 2 = Disabled
// where 1 means "allowed without logging"). The GenAI features registered in
// optimization_guide's EnterprisePolicyRegistry (Help me write, Autofill AI,
// AI history search, Tab compare, AI themes, ...) default to Disabled there
// (chromium_patches/.../enterprise_policy_registry.cc). Not shown as managed:
// only the default changes.
void SetGoogleAiProfileDefaults(user_prefs::PrefRegistrySyncable* registry) {
  // Gemini in Chrome (glic) and its browser actor.
  SetDefaultIfRegistered(registry, optimization_guide::prefs::kGeminiSettings,
                         base::Value(1));
  // AI Mode in the address bar and the new tab page.
  SetDefaultIfRegistered(registry, omnibox::kAIModeSettings, base::Value(1));
  // Google Lens overlay (sends the page's pixels to Google).
  SetDefaultIfRegistered(registry, lens::prefs::kLensOverlaySettings,
                         base::Value(1));
  // Sharing page content with Google Search (contextual search).
  SetDefaultIfRegistered(registry,
                         contextual_search::kSearchContentSharingSettings,
                         base::Value(1));
  // Gemini in DevTools.
  SetDefaultIfRegistered(registry, prefs::kDevToolsGenAiSettings,
                         base::Value(2));
  // The web's built-in AI APIs (Prompt, Summarizer, Writer, Rewriter,
  // Proofreader, Translator) that run Google's on-device model.
  SetDefaultIfRegistered(registry, policy::policy_prefs::kBuiltInAIAPIsEnabled,
                         base::Value(false));
}

}  // namespace

void SetProfilePrefDefaults(user_prefs::PrefRegistrySyncable* registry) {
  registry->SetDefaultPrefValue(prefs::kSafeBrowsingEnabled,
                                base::Value(false));
  registry->SetDefaultPrefValue(translate::prefs::kOfferTranslateEnabled,
                                base::Value(false));
#if BUILDFLAG(ENABLE_EXTENSIONS_CORE)
  registry->SetDefaultPrefValue(
      extensions::pref_names::kBlockExternalExtensions, base::Value(true));
#endif
  // Shields: third-party cookies blocked by default (Settings > Privacy keeps
  // the user's choice).
  registry->SetDefaultPrefValue(
      prefs::kCookieControlsMode,
      base::Value(static_cast<int>(
          content_settings::CookieControlsMode::kBlockThirdParty)));
  SetGoogleAiProfileDefaults(registry);
}

void SetLocalStatePrefDefaults(PrefRegistrySimple* registry) {
  registry->SetDefaultPrefValue(metrics::prefs::kMetricsReportingEnabled,
                                base::Value(false));
  // Google's on-device model (Gemini Nano) is never downloaded: 1 = Disabled
  // (GenAILocalFoundationalModelSettings).
  SetDefaultIfRegistered(
      registry,
      optimization_guide::model_execution::prefs::localstate::
          kGenAILocalFoundationalModelEnterprisePolicySettings,
      base::Value(1));
  // ...and Chrome's own "On-device AI" setting off too. With either off,
  // Chromium also deletes a model downloaded before (ManifestMonitor's
  // uninstall manifest).
  SetDefaultIfRegistered(registry,
                         optimization_guide::model_execution::prefs::
                             localstate::kOnDeviceAiUserSettingsEnabled,
                         base::Value(false));
}

}  // namespace sumo_privacy
