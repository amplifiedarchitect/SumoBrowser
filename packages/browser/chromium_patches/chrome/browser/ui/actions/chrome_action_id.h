diff --git a/chrome/browser/ui/actions/chrome_action_id.h b/chrome/browser/ui/actions/chrome_action_id.h
index 9598e87ed0caa94e1673059f5c99ffc66c56de0b..c437a575d31246cdbe8da1ede7c16d3d1b8b5450 100644
--- a/chrome/browser/ui/actions/chrome_action_id.h
+++ b/chrome/browser/ui/actions/chrome_action_id.h
@@ -290,6 +290,10 @@
   E(kActionShowPaymentsChurnedUsersBubble) \
   /*Contextual Tasks*/ \
   E(kActionContextualTasksCloseSidePanel) \
+  /* Sumo */ \
+  E(kActionSumoNewTorWindow, IDC_SUMO_NEW_TOR_WINDOW) \
+  E(kActionSumoNewTorConnectionForSite, IDC_SUMO_NEW_TOR_CONNECTION_FOR_SITE) \
+  E(kActionSumoCycleThirdPartyLlmProvider, IDC_CYCLE_THIRD_PARTY_LLM_PROVIDER) \
 
 #if BUILDFLAG(IS_CHROMEOS)
 #define CHROME_PLATFORM_SPECIFIC_ACTION_IDS \
@@ -357,7 +361,9 @@
   E(kActionSidePanelShowSideSearch) \
   E(kActionSidePanelShowMerchantTrust) \
   E(kActionSidePanelShowTabsFromOtherDevices, \
-    IDC_SHOW_TABS_FROM_OTHER_DEVICES_SIDE_PANEL)
+    IDC_SHOW_TABS_FROM_OTHER_DEVICES_SIDE_PANEL) \
+  E(kActionSidePanelShowThirdPartyLlm, IDC_SHOW_THIRD_PARTY_LLM_SIDE_PANEL) \
+  E(kActionSumoAgent, IDC_TOGGLE_SUMO_AGENT)
 
 #define TOOLBAR_PINNABLE_ACTION_IDS \
   E(kActionHome, IDC_HOME) \
