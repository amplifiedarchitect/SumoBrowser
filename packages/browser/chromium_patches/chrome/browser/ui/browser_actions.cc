diff --git a/chrome/browser/ui/browser_actions.cc b/chrome/browser/ui/browser_actions.cc
index 120fdf2b9c85c0dceb938f00f4ef53b73d668fe4..b7b868d65ca6a99aa27e8ec30b70f21df7a356ae 100644
--- a/chrome/browser/ui/browser_actions.cc
+++ b/chrome/browser/ui/browser_actions.cc
@@ -25,6 +25,9 @@
 #include "build/branding_buildflags.h"
 #include "chrome/app/chrome_command_ids.h"
 #include "chrome/app/vector_icons/vector_icons.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/sumo_tor/sumo_tor_profile.h"
+#include "chrome/browser/ui/sumo_tor/sumo_tor_window.h"
 #include "chrome/browser/browsing_data/browsing_data_important_sites_util.h"
 #include "chrome/browser/contextual_cueing/contextual_cueing_controller.h"
 #include "chrome/browser/contextual_cueing/features.h"
@@ -33,6 +36,8 @@
 #include "chrome/browser/contextual_tasks/entry_point_eligibility_manager.h"
 #include "chrome/browser/devtools/devtools_window.h"
 #include "chrome/browser/enterprise/isolated_mode/isolated_mode_settings_service_factory.h"
+#include "chrome/browser/extensions/api/side_panel/side_panel_service.h"
+#include "chrome/browser/extensions/extension_tab_util.h"
 #include "chrome/browser/glic/browser_ui/glic_vector_icon_manager.h"
 #include "chrome/browser/glic/glic_pref_names.h"
 #include "chrome/browser/glic/host/glic.mojom.h"
@@ -46,6 +51,7 @@
 #include "chrome/browser/glic/selection/selection_overlay_invocation_helper.h"
 #include "chrome/browser/history_clusters/history_clusters_side_panel_utils.h"
 #include "chrome/browser/indigo/indigo_page_action_controller.h"
+#include "chrome/browser/infobars/simple_alert_infobar_creator.h"
 #include "chrome/browser/lifetime/application_lifetime.h"
 #include "chrome/browser/media/router/media_router_feature.h"
 #include "chrome/browser/prefs/incognito_mode_prefs.h"
@@ -122,7 +128,9 @@
 #include "chrome/browser/ui/browser_element_identifiers.h"
 #include "chrome/browser/ui/browser_select_file_dialog_controller.h"
 #include "chrome/browser/ui/browser_window.h"
+#include "chrome/browser/ui/browser_window/public/browser_window_features.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
+#include "chrome/browser/ui/views/side_panel/third_party_llm/third_party_llm_panel_coordinator.h"
 #include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
 #include "chrome/browser/ui/bubble_anchor_util.h"
 #include "chrome/browser/ui/chrome_pages.h"
@@ -135,6 +143,7 @@
 #include "chrome/browser/ui/global_error/global_error.h"
 #include "chrome/browser/ui/global_error/global_error_service.h"
 #include "chrome/browser/ui/global_error/global_error_service_factory.h"
+#include "chrome/browser/ui/extensions/extension_side_panel_utils.h"
 #include "chrome/browser/ui/intent_picker_tab_helper.h"
 #include "chrome/browser/ui/lens/lens_overlay_controller.h"
 #include "chrome/browser/ui/lens/lens_overlay_entry_point_controller.h"
@@ -216,6 +225,7 @@
 #include "components/content_settings/core/common/features.h"
 #include "components/contextual_tasks/public/features.h"
 #include "components/feature_engagement/public/feature_constants.h"
+#include "components/infobars/content/content_infobar_manager.h"
 #include "components/lens/lens_features.h"
 #include "components/lens/lens_overlay_invocation_source.h"
 #include "components/media_router/browser/media_router_dialog_controller.h"
@@ -254,6 +264,7 @@
 #include "components/user_prefs/user_prefs.h"
 #include "components/vector_icons/vector_icons.h"
 #include "components/webapps/browser/installable/installable_metrics.h"
+#include "extensions/browser/extension_registry.h"
 #include "printing/buildflags/buildflags.h"
 #include "services/on_device_model/public/cpp/buildflags.h"
 #include "third_party/omnibox_proto/chrome_aim_entry_point.pb.h"
@@ -577,6 +588,94 @@ void BrowserActions::InitializeSidePanelActions() {
             .Build());
   }
 
+  // The window coordinator registers the matching entry; the action keeps
+  // the same feature gate so a disabled panel cannot be opened or pinned.
+  if (base::FeatureList::IsEnabled(features::kThirdPartyLlmPanel)) {
+    root_action_item_->AddChild(
+        SidePanelAction(SidePanelEntryId::kThirdPartyLlm,
+                        IDS_THIRD_PARTY_LLM_TITLE, IDS_THIRD_PARTY_LLM_TITLE,
+                        vector_icons::kChatOrangeIcon,
+                        kActionSidePanelShowThirdPartyLlm, bwi, true)
+            .Build());
+  }
+
+  if (sumo::IsAgentExtension(sumo::kAgentExtensionId)) {
+    root_action_item_->AddChild(
+        actions::ActionItem::Builder(
+            base::BindRepeating(
+                [](BrowserWindowInterface* bwi, actions::ActionItem* item,
+                   actions::ActionInvocationContext context) {
+                  auto* tab = bwi->GetActiveTabInterface();
+                  if (!tab || !tab->GetContents()) {
+                    LOG(WARNING) << "sumo: No active tab for Agent action";
+                    return;
+                  }
+
+                  content::WebContents* contents = tab->GetContents();
+                  Profile* profile = Profile::FromBrowserContext(
+                      contents->GetBrowserContext());
+
+                  const extensions::Extension* extension =
+                      extensions::ExtensionRegistry::Get(profile)
+                          ->enabled_extensions()
+                          .GetByID(sumo::kAgentExtensionId);
+                  if (!extension) {
+                    LOG(WARNING) << "sumo: Agent extension not found";
+                    infobars::ContentInfoBarManager* infobar_manager =
+                        infobars::ContentInfoBarManager::FromWebContents(
+                            contents);
+                    if (infobar_manager) {
+                      CreateSimpleAlertInfoBar(
+                          ConfirmInfoBarCreationAllowlist::GetPassKeyForSumo(),
+                          infobar_manager,
+                          infobars::InfoBarDelegate::
+                              SUMO_AGENT_INSTALLING_INFOBAR_DELEGATE,
+                          nullptr,
+                          u"Sumo Agent is being set up. Please try "
+                          u"again shortly.",
+                          /*auto_expire=*/true,
+                          /*should_animate=*/true,
+                          /*closeable=*/true);
+                    }
+                    return;
+                  }
+
+                  int tab_id = extensions::ExtensionTabUtil::GetTabId(contents);
+                  LOG(INFO) << "sumo: Agent toolbar action for tab_id="
+                            << tab_id;
+
+                  extensions::SidePanelService* service =
+                      extensions::SidePanelService::Get(profile);
+                  if (!service) {
+                    LOG(WARNING) << "sumo: SidePanelService not found";
+                    return;
+                  }
+
+                  auto result = service->SumoToggleSidePanelForTab(
+                      *extension, profile, tab_id,
+                      /*include_incognito_information=*/true,
+                      /*desired_state=*/std::nullopt);
+
+                  if (!result.has_value()) {
+                    LOG(WARNING)
+                        << "sumo: Agent toggle failed: " << result.error();
+                  } else {
+                    LOG(INFO)
+                        << "sumo: Agent toggle result: " << result.value();
+                  }
+                },
+                bwi))
+            .SetActionId(kActionSumoAgent)
+            .SetText(u"Assistant")
+            .SetTooltipText(u"Ask Sumo")
+            .SetImage(ui::ImageModel::FromResourceId(IDR_PRODUCT_LOGO_16))
+            .SetProperty(
+                actions::kActionItemPinnableKey,
+                std::underlying_type_t<actions::ActionPinnableState>(
+                    actions::ActionPinnableState::kEnterpriseControlled))
+            .Build());
+  }
+
   if (base::FeatureList::IsEnabled(features::kByDateHistoryInSidePanel)) {
     root_action_item_->AddChild(
         SidePanelAction(SidePanelEntryId::kHistory, IDS_HISTORY_TITLE,
@@ -1257,6 +1356,62 @@ void BrowserActions::InitializeChromeMenuActions() {
               GetSynonymsForAction(IDS_ACTION_SYNONYMS_NEW_INCOGNITO_WINDOW))
           .Build());
 
+  // Sumo: New Tor window (IDC_SUMO_NEW_TOR_WINDOW, app menu, Alt+Shift+O).
+  root_action_item_->AddChild(
+      actions::ActionItem::Builder(
+          base::BindRepeating(
+              [](Profile* profile, actions::ActionItem* item,
+                 actions::ActionInvocationContext context) {
+                sumo_tor::OpenTorWindow(profile, GURL());
+              },
+              profile))
+          .SetActionId(kActionSumoNewTorWindow)
+          .SetText(u"New Incognito window with Tor")
+          .SetImage(ui::ImageModel::FromVectorIcon(
+              kSumoTorIcon, ui::kColorMenuIcon,
+              ui::SimpleMenuModel::kDefaultIconSize))
+          .SetEnabled(!is_guest_session)
+          .Build());
+
+  // Sumo: New Tor connection for this site (Tor windows only).
+  root_action_item_->AddChild(
+      actions::ActionItem::Builder(
+          base::BindRepeating(
+              [](BrowserWindowInterface* bwi, actions::ActionItem* item,
+                 actions::ActionInvocationContext context) {
+                if (content::WebContents* contents =
+                        bwi->GetTabStripModel()->GetActiveWebContents()) {
+                  sumo_tor::NewTorConnectionForSite(contents);
+                }
+              },
+              bwi))
+          .SetActionId(kActionSumoNewTorConnectionForSite)
+          .SetText(u"New Tor connection for this site")
+          .SetImage(ui::ImageModel::FromVectorIcon(
+              kSumoTorIcon, ui::kColorMenuIcon,
+              ui::SimpleMenuModel::kDefaultIconSize))
+          .SetEnabled(sumo_tor::IsTorProfile(profile))
+          .Build());
+
+  // Sumo: the next provider in the LLM panel (IDC_CYCLE_THIRD_PARTY_LLM_PROVIDER;
+  // Chromium 160 runs every browser command through its action).
+  if (base::FeatureList::IsEnabled(features::kThirdPartyLlmPanel)) {
+    root_action_item_->AddChild(
+        actions::ActionItem::Builder(
+            base::BindRepeating(
+                [](BrowserWindowInterface* bwi, actions::ActionItem* item,
+                   actions::ActionInvocationContext context) {
+                  if (ThirdPartyLlmPanelCoordinator* coordinator =
+                          bwi->GetFeatures()
+                              .third_party_llm_panel_coordinator()) {
+                    coordinator->CycleProvider();
+                  }
+                },
+                bwi))
+            .SetActionId(kActionSumoCycleThirdPartyLlmProvider)
+            .Build());
+  }
+
   root_action_item_->AddChild(
       ChromeMenuAction(
           base::BindRepeating(
