diff --git a/components/component_updater/component_updater_service_internal.h b/components/component_updater/component_updater_service_internal.h
index 84ac4dc603d01b10533fa7dc91472da146111178..cb0d55cee484b87dd848131b4ace1f68010e1ece 100644
--- a/components/component_updater/component_updater_service_internal.h
+++ b/components/component_updater/component_updater_service_internal.h
@@ -21,6 +21,7 @@
 #include "base/timer/timer.h"
 #include "build/branding_buildflags.h"
 #include "components/component_updater/update_scheduler.h"
+#include "components/prefs/pref_change_registrar.h"
 #include "components/update_client/persisted_data.h"
 #include "net/base/network_change_notifier.h"
 
@@ -106,6 +107,11 @@ class CrxUpdateService
 
   bool DoUnregisterComponent(const std::string& id);
 
+  // Sumo: true while the "Google component updates" switch is on (or the
+  // embedder does not register it). Off: no update check reaches the network.
+  bool SumoUpdatesAllowed() const;
+  void OnSumoUpdatesPrefChanged();
+
   CrxComponent ToCrxComponent(const ComponentRegistration& component) const;
 
   std::optional<ComponentRegistration> GetComponent(
@@ -202,6 +208,9 @@ class CrxUpdateService
   std::unique_ptr<RequiredComponentsController> required_components_controller_;
 #endif
 
+  // Sumo: watches prefs::kSumoComponentUpdatesEnabled.
+  PrefChangeRegistrar sumo_pref_registrar_;
+
   base::WeakPtrFactory<CrxUpdateService> weak_ptr_factory_{this};
 };
 
