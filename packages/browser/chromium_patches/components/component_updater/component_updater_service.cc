diff --git a/components/component_updater/component_updater_service.cc b/components/component_updater/component_updater_service.cc
index 22662f538fe7aa8927bb8ee0e5f9b14ef155201b..0717ed9d09b907a69ae60df2bfc4af90e9ea4585 100644
--- a/components/component_updater/component_updater_service.cc
+++ b/components/component_updater/component_updater_service.cc
@@ -102,6 +102,33 @@ CrxUpdateService::CrxUpdateService(scoped_refptr<Configurator> config,
   AddObserver(this);
   net::NetworkChangeNotifier::AddConnectionCostObserver(this);
   net::NetworkChangeNotifier::AddNetworkChangeObserver(this);
+
+  // Sumo: turning the Google component updates switch on checks for updates
+  // right away, so no restart is needed.
+  PrefService* pref_service = config_->GetPrefService();
+  if (pref_service &&
+      pref_service->FindPreference(prefs::kSumoComponentUpdatesEnabled)) {
+    sumo_pref_registrar_.Init(pref_service);
+    sumo_pref_registrar_.Add(
+        prefs::kSumoComponentUpdatesEnabled,
+        base::BindRepeating(&CrxUpdateService::OnSumoUpdatesPrefChanged,
+                            base::Unretained(this)));
+  }
+}
+
+bool CrxUpdateService::SumoUpdatesAllowed() const {
+  PrefService* pref_service = config_->GetPrefService();
+  return !pref_service ||
+         !pref_service->FindPreference(prefs::kSumoComponentUpdatesEnabled) ||
+         pref_service->GetBoolean(prefs::kSumoComponentUpdatesEnabled);
+}
+
+void CrxUpdateService::OnSumoUpdatesPrefChanged() {
+  DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+  if (SumoUpdatesAllowed()) {
+    VLOG(1) << "sumo: Google component updates turned on, checking now";
+    CheckForUpdates();
+  }
 }
 
 CrxUpdateService::~CrxUpdateService() {
@@ -351,6 +378,11 @@ const CrxUpdateItem* CrxUpdateService::GetComponentState(
 void CrxUpdateService::MaybeThrottle(const std::string& id,
                                      base::OnceClosure callback) {
   DCHECK_CALLED_ON_VALID_SEQUENCE(sequence_checker_);
+  // Sumo: no update can run while the switch is off; never hold the request.
+  if (!SumoUpdatesAllowed()) {
+    std::move(callback).Run();
+    return;
+  }
   const auto it = components_.find(id);
   if (it != components_.end()) {
     if (OnDemandUpdateWithCooldown(id)) {
@@ -428,6 +460,17 @@ void CrxUpdateService::OnDemandUpdateInternal(const std::string& id,
     }
   }
 
+  // Sumo: the Google component updates switch is off.
+  if (!SumoUpdatesAllowed()) {
+    VLOG(1) << "sumo: Google component updates are off; skipped " << id;
+    if (!callback.is_null()) {
+      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
+          FROM_HERE, base::BindOnce(std::move(callback),
+                                    update_client::Error::UPDATE_CANCELED));
+    }
+    return;
+  }
+
   UMA_HISTOGRAM_ENUMERATION("ComponentUpdater.Calls", UPDATE_TYPE_MANUAL,
                             UPDATE_TYPE_COUNT);
   StartOnDemandUpdate(id, priority, std::move(callback));
@@ -463,7 +506,8 @@ void CrxUpdateService::CheckForUpdates() {
   UMA_HISTOGRAM_ENUMERATION("ComponentUpdater.Calls", UPDATE_TYPE_AUTOMATIC,
                             UPDATE_TYPE_COUNT);
 
-  if (components_order_.empty()) {
+  // Sumo: the Google component updates switch is off (the default).
+  if (components_order_.empty() || !SumoUpdatesAllowed()) {
     return;
   }
 
@@ -753,6 +797,8 @@ void RegisterComponentUpdateServicePrefs(PrefRegistrySimple* registry) {
 
   registry->RegisterBooleanPref(prefs::kComponentUpdatesEnabled,
                                 kComponentUpdatesEnabledByDefault);
+  // Sumo: off until the user turns it on.
+  registry->RegisterBooleanPref(prefs::kSumoComponentUpdatesEnabled, false);
 }
 
 }  // namespace component_updater
