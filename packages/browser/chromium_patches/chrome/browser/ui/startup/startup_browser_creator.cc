diff --git a/chrome/browser/ui/startup/startup_browser_creator.cc b/chrome/browser/ui/startup/startup_browser_creator.cc
index e9687f7f8b507e77fc60fd43984ae55790b2d533..65550f31b2cea64015dfb059a9379e879057feae 100644
--- a/chrome/browser/ui/startup/startup_browser_creator.cc
+++ b/chrome/browser/ui/startup/startup_browser_creator.cc
@@ -46,6 +46,9 @@
 #include "chrome/browser/apps/platform_apps/platform_app_launch.h"
 #include "chrome/browser/browser_features.h"
 #include "chrome/browser/browser_process.h"
+#include "chrome/browser/sumo/core/sumo_constants.h"
+#include "chrome/browser/sumo/onboarding/sumo_onboarding_prefs.h"
+#include "chrome/browser/ui/sumo_link/sumo_link_tray.h"
 #include "chrome/browser/extensions/startup_helper.h"
 #include "chrome/browser/first_run/first_run.h"
 #include "chrome/browser/global_features.h"
@@ -564,6 +567,64 @@ void OpenNewWindowForFirstRun(const base::CommandLine& command_line,
 }
 #endif  // BUILDFLAG(ENABLE_DICE_SUPPORT)
 
+#if !BUILDFLAG(IS_CHROMEOS)
+// Exit callback for the Sumo onboarding first-run flow. Opens a browser
+// window whether onboarding completed or was dismissed (close/cancel/crash),
+// so the user is never left without a window. Chromium's finish reason is
+// accepted for callback compatibility; Sumo gates its handoff on status
+// after the native extension-readiness check.
+void OpenNewWindowForSumoOnboarding(
+    const base::CommandLine& command_line,
+    Profile* profile,
+    const base::FilePath& cur_dir,
+    const std::vector<GURL>& first_run_urls,
+    chrome::startup::IsProcessStartup process_startup,
+    chrome::startup::IsFirstRun is_first_run,
+    ProfilePicker::FirstRunExitStatus status,
+    ProfilePicker::FirstRunFinishReason /*finish_reason*/) {
+  // kAbortTask: a newer first-run attempt took over the picker and owns the
+  // launch. kAbandonedFlow: the user reached a browser window some other way
+  // or quit the app from the onboarding window.
+  if (status == ProfilePicker::FirstRunExitStatus::kAbortTask ||
+      status == ProfilePicker::FirstRunExitStatus::kAbandonedFlow) {
+    return;
+  }
+
+  // On Mac, Cmd+Q closes the onboarding window and reports kQuitAtEnd here;
+  // opening a window would fight the in-flight shutdown.
+  if (browser_shutdown::IsTryingToQuit() ||
+      browser_shutdown::HasShutdownStarted()) {
+    return;
+  }
+
+  if (status == ProfilePicker::FirstRunExitStatus::kCompleted) {
+    ProfilePicker::SetOpenCommandLineUrlsInNextProfileOpened(true);
+    // kCompleted is posted only after the target profile's primary extension
+    // enters ExtensionRegistry::ready_extensions(). Do not move this URL into
+    // the picker launch: supplying provider prefs alone cannot authorize it.
+    // Sumo onboarding hands off to the agent extension so the user
+    // can finish setting up a provider or coding agent; a chrome:// page
+    // cannot navigate there itself. The target is the first-run setup step,
+    // not the settings page: it drops the user straight into the new tab page
+    // once they connect something.
+    std::vector<GURL> tabs = first_run_urls;
+    tabs.emplace_back(std::string("chrome-extension://") +
+                      sumo::kAgentExtensionId +
+                      "/app.html#/onboarding/ai");
+    ProfilePicker::SetFirstRunTabsInNextProfileOpened(tabs);
+    return;
+  }
+
+  // Must precede LaunchBrowser(): it re-checks ShouldShow() and would
+  // re-open the onboarding picker mid-teardown.
+  sumo::onboarding::MarkCompleted(profile);
+
+  StartupBrowserCreator browser_creator;
+  browser_creator.LaunchBrowser(command_line, profile, cur_dir, process_startup,
+                                is_first_run, /*restore_tabbed_browser=*/true);
+}
+#endif  // !BUILDFLAG(IS_CHROMEOS)
+
 #if BUILDFLAG(IS_CHROMEOS)
 // Returns the app id of the kiosk app associated with the current user session.
 // Returns nullopt for non-kiosk user sessions and for ARCVM kiosk sessions,
@@ -818,6 +879,24 @@ void StartupBrowserCreator::LaunchBrowser(
       command_line, {profile, StartupProfileMode::kBrowserWindow});
 
   if (!IsSilentLaunchEnabled(command_line, profile)) {
+#if !BUILDFLAG(IS_CHROMEOS)
+    sumo::onboarding::NeutralizeUpstreamFirstRun();
+
+    if (!command_line.HasSwitch(switches::kNoFirstRun) &&
+        sumo::onboarding::ShouldShow(profile)) {
+      // Sumo onboarding is now the first-run experience. Stand down
+      // Chromium's DICE first-run so it does not re-intercept the browser
+      // launch when onboarding completes (which would deadlock with no window).
+      sumo::onboarding::NeutralizeUpstreamFirstRun();
+      ProfilePicker::Show(ProfilePicker::Params::ForFirstRun(
+          profile->GetPath(),
+          base::BindOnce(&OpenNewWindowForSumoOnboarding, command_line,
+                         profile, cur_dir, first_run_tabs_, process_startup,
+                         is_first_run)));
+      return;
+    }
+#endif  // !BUILDFLAG(IS_CHROMEOS)
+
 #if BUILDFLAG(ENABLE_DICE_SUPPORT)
     auto* fre_service = FirstRunServiceFactory::GetForBrowserContext(profile);
     if (fre_service && fre_service->ShouldOpenFirstRun()) {
@@ -1713,6 +1792,12 @@ void StartupBrowserCreator::ProcessCommandLineAlreadyRunning(
     return;
   }
 
+  // Sumo: launched again (a shortcut, the taskbar) while Sumo runs in
+  // the system tray: its window comes back instead of a new one.
+  if (sumo_link_tray::RestoreForLaunch(command_line)) {
+    return;
+  }
+
   ProfileManager* profile_manager = g_browser_process->profile_manager();
 
   // `GetPrivateProfileIfRequested()` opens the Guest profile synchronously
