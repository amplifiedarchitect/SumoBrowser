diff --git a/chrome/browser/sumo/onboarding/sumo_onboarding.h b/chrome/browser/sumo/onboarding/sumo_onboarding.h
new file mode 100644
index 0000000000000000000000000000000000000000..ef9ebe21c94c7803e471b7267e8ec5b362bb53ec
--- /dev/null
+++ b/chrome/browser/sumo/onboarding/sumo_onboarding.h
@@ -0,0 +1,68 @@
+// Copyright 2026 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_ONBOARDING_SUMO_ONBOARDING_H_
+#define CHROME_BROWSER_SUMO_ONBOARDING_SUMO_ONBOARDING_H_
+
+#include "base/functional/callback_forward.h"
+#include "base/memory/raw_ptr.h"
+#include "base/memory/ref_counted.h"
+#include "content/public/browser/web_ui_controller.h"
+#include "content/public/browser/webui_config.h"
+
+// The first-run step owns this across WebUI reloads. The page observes native
+// completion state; it does not own the registry wait or infer readiness.
+struct SumoOnboardingSetupState
+    : public base::RefCounted<SumoOnboardingSetupState> {
+  SumoOnboardingSetupState();
+  enum class Status { kIdle, kPreparing, kFailed, kReady };
+  Status status = Status::kIdle;
+  unsigned int attempt = 0;
+  bool completion_handled = false;
+
+ private:
+  friend class base::RefCounted<SumoOnboardingSetupState>;
+  ~SumoOnboardingSetupState();
+};
+
+using SumoOnboardingEnsureReady =
+    base::RepeatingCallback<void(base::OnceCallback<void(bool)>)>;
+
+namespace content {
+class NavigationThrottleRegistry;
+}
+
+class SumoOnboardingHandler;
+class SumoOnboarding;
+
+class SumoOnboardingUIConfig
+    : public content::DefaultWebUIConfig<SumoOnboarding> {
+ public:
+  SumoOnboardingUIConfig();
+};
+
+class SumoOnboarding : public content::WebUIController {
+ public:
+  explicit SumoOnboarding(content::WebUI* web_ui);
+  SumoOnboarding(const SumoOnboarding&) = delete;
+  SumoOnboarding& operator=(const SumoOnboarding&) = delete;
+  ~SumoOnboarding() override;
+
+  // Legacy resources navigate immediately after COMPLETE. Retain the native
+  // setup page until the flow opens its destination after the READY callback.
+  static void MaybeCreateNavigationThrottle(
+      content::NavigationThrottleRegistry& registry);
+
+  void SetCompletionCallback(
+      base::RepeatingClosure completion_callback,
+      SumoOnboardingEnsureReady ensure_ready,
+      scoped_refptr<SumoOnboardingSetupState> setup_state);
+
+ private:
+  raw_ptr<SumoOnboardingHandler> handler_ = nullptr;
+
+  WEB_UI_CONTROLLER_TYPE_DECL();
+};
+
+#endif  // CHROME_BROWSER_SUMO_ONBOARDING_SUMO_ONBOARDING_H_
