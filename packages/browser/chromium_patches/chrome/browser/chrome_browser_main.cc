diff --git a/chrome/browser/chrome_browser_main.cc b/chrome/browser/chrome_browser_main.cc
index 4c1f15640fad4ba017552e5fd876a4ead79d3782..ad7518864b84fcf3002af86537dbba66cb4c6df0 100644
--- a/chrome/browser/chrome_browser_main.cc
+++ b/chrome/browser/chrome_browser_main.cc
@@ -36,6 +36,12 @@
 #include "chrome/browser/browser_process.h"
 #include "chrome/browser/browser_process_impl.h"
 #include "chrome/browser/chrome_browser_field_trials.h"
+#include "chrome/browser/sumo/server/sumo_server_manager.h"
+#include "chrome/browser/sumo_link/sumo_link_manager.h"
+#if !BUILDFLAG(IS_ANDROID)
+#include "chrome/browser/ui/sumo_link/sumo_link_tray.h"
+#include "chrome/browser/ui/sumo_notices/sumo_notices_service.h"
+#endif
 #include "chrome/browser/chrome_browser_main_extra_parts.h"
 #include "chrome/browser/component_updater/registration.h"
 #include "chrome/browser/enterprise/browser_management/management_service_factory.h"
@@ -1397,6 +1403,43 @@ int ChromeBrowserMainParts::PreCreateThreadsImpl() {
   }
 #endif
 
+#if BUILDFLAG(IS_MAC)
+  // Install iCloud Passwords native messaging host manifest.
+  //
+  // Why this runs on every startup (not just first run):
+  // - First-run only would miss existing users upgrading to this version
+  // - The "First Run" sentinel already exists for them, so IsChromeFirstRun()
+  //   returns false and first-run code is skipped entirely
+  // - Running every startup also self-heals if the manifest is deleted
+  // - The PathExists check makes this cheap (~0.1ms) when file already exists
+  {
+    base::FilePath native_messaging_dir;
+    if (base::PathService::Get(chrome::DIR_USER_NATIVE_MESSAGING,
+                               &native_messaging_dir)) {
+      // Ensure directory exists for users who installed before first-run
+      // directory creation was added.
+      if (!base::PathExists(native_messaging_dir))
+        base::CreateDirectory(native_messaging_dir);
+
+      const base::FilePath manifest_path =
+          native_messaging_dir.Append("com.apple.passwordmanager.json");
+      if (!base::PathExists(manifest_path)) {
+        constexpr std::string_view kICloudPasswordsManifest = R"({
+    "name": "com.apple.passwordmanager",
+    "description": "PasswordManagerBrowserExtensionHelper",
+    "path": "/System/Cryptexes/App/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper",
+    "type": "stdio",
+    "allowed_origins": [
+        "chrome-extension://pejdijmoenmkgeppbflobdenhhabjlaj/",
+        "chrome-extension://mfbcdcnpokpoajjciilocoachedjkima/"
+    ]
+})";
+        base::WriteFile(manifest_path, kICloudPasswordsManifest);
+      }
+    }
+  }
+#endif  // BUILDFLAG(IS_MAC)
+
 #if BUILDFLAG(IS_MAC)
 #if defined(ARCH_CPU_X86_64)
   // The use of Rosetta to run the x64 version of Chromium on Arm is neither
@@ -1774,6 +1817,16 @@ void ChromeBrowserMainParts::PostBrowserStart() {
     chrome_extra_part->PostBrowserStart();
   }
 
+#if !BUILDFLAG(IS_ANDROID)
+  // Sumo: Sumo notifications (official build, or the test feed).
+  sumo_notices::SumoNoticesService::GetInstance()->Start();
+#endif
+  // Sumo: Sumo Link follows its switch (off by default: nothing runs).
+  sumo_link::SumoLinkManager::GetInstance()->Start();
+#if !BUILDFLAG(IS_ANDROID)
+  sumo_link_tray::StartInTray(*base::CommandLine::ForCurrentProcess());
+#endif
+
   browser_process_->browser_policy_connector()->OnBrowserStarted();
 
 #if BUILDFLAG(ENABLE_PROCESS_SINGLETON)
@@ -2008,6 +2061,15 @@ int ChromeBrowserMainParts::PreMainMessageLoopRunImpl() {
     g_browser_process->CreateDevToolsAutoOpener();
   }
 
+  // Sumo: Start AFTER CreateDevToolsProtocolHandler so that Sumo's
+  // CDP handler replaces Chromium's (StartRemoteDebuggingServer is a global
+  // singleton — the last caller wins).
+#if !BUILDFLAG(IS_ANDROID)
+  // The agent server is a desktop sidecar (its Shutdown is desktop-only too).
+  LOG(INFO) << "sumo: Starting Sumo server process";
+  sumo::SumoServerManager::GetInstance()->Start();
+#endif
+
   // Needs to be done before PostProfileInit, since the SODA Installer setup is
   // called inside PostProfileInit and depends on it.
   if (!base::CommandLine::ForCurrentProcess()->HasSwitch(
@@ -2307,6 +2369,10 @@ void ChromeBrowserMainParts::PostMainMessageLoopRun() {
     chrome_extra_part->PostMainMessageLoopRun();
   }
 
+  // Sumo: Stop the Sumo server during shutdown
+  LOG(INFO) << "sumo: Stopping Sumo server process";
+  sumo::SumoServerManager::GetInstance()->Shutdown();
+
   TranslateService::Shutdown();
 
 #if BUILDFLAG(ENABLE_PROCESS_SINGLETON)
