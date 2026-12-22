diff --git a/chrome/browser/sumo/extensions/sumo_extension_installer.h b/chrome/browser/sumo/extensions/sumo_extension_installer.h
new file mode 100644
index 0000000000000000000000000000000000000000..f1468df506607a511acda105bd3c429877e52c19
--- /dev/null
+++ b/chrome/browser/sumo/extensions/sumo_extension_installer.h
@@ -0,0 +1,61 @@
+// Copyright 2024 The Chromium Authors
+// Use of this source code is governed by a BSD-style license that can be
+// found in the LICENSE file.
+
+#ifndef CHROME_BROWSER_SUMO_EXTENSIONS_SUMO_EXTENSION_INSTALLER_H_
+#define CHROME_BROWSER_SUMO_EXTENSIONS_SUMO_EXTENSION_INSTALLER_H_
+
+#include <string>
+#include <vector>
+
+#include "base/files/file_path.h"
+#include "base/functional/callback.h"
+#include "base/memory/weak_ptr.h"
+#include "base/values.h"
+
+namespace sumo {
+
+// Local provider metadata, not an installation result. Valid entries survive a
+// partial bundle so the coordinator can publish them and retain them for Retry.
+struct BundleDiscoveryResult {
+  BundleDiscoveryResult();
+  ~BundleDiscoveryResult();
+  BundleDiscoveryResult(BundleDiscoveryResult&&);
+  BundleDiscoveryResult& operator=(BundleDiscoveryResult&&);
+
+  base::DictValue prefs;
+  base::FilePath bundled_path;
+  bool complete = false;
+};
+
+// Discovers local CRXs for Chromium's external provider. This helper never
+// installs or fetches anything: provider readiness must not depend on network,
+// and the loader separately observes the primary extension's registry READY.
+class SumoExtensionInstaller {
+ public:
+  using DiscoveryCallback =
+      base::OnceCallback<void(BundleDiscoveryResult result)>;
+
+  SumoExtensionInstaller();
+  ~SumoExtensionInstaller();
+
+  SumoExtensionInstaller(const SumoExtensionInstaller&) = delete;
+  SumoExtensionInstaller& operator=(const SumoExtensionInstaller&) =
+      delete;
+
+  // Replies on the calling UI sequence, including for an absent/invalid bundle.
+  // Destruction cancels the reply; it does not interrupt the bounded file read.
+  void DiscoverBundled(DiscoveryCallback callback);
+
+ private:
+  static BundleDiscoveryResult ReadBundledManifest(
+      std::vector<std::string> active_ids);
+  void OnBundledLoadComplete(DiscoveryCallback callback,
+                             BundleDiscoveryResult result);
+
+  base::WeakPtrFactory<SumoExtensionInstaller> weak_ptr_factory_{this};
+};
+
+}  // namespace sumo
+
+#endif  // CHROME_BROWSER_SUMO_EXTENSIONS_SUMO_EXTENSION_INSTALLER_H_
