diff --git a/components/sync/base/features.cc b/components/sync/base/features.cc
index 134b76777595b55e7af29b3f547687d3881082ad..8479f652e9090e0cc99859c607f2986cc99b05fd 100644
--- a/components/sync/base/features.cc
+++ b/components/sync/base/features.cc
@@ -35,9 +35,8 @@ BASE_FEATURE(kSyncNotebook, base::FEATURE_DISABLED_BY_DEFAULT);
 
 BASE_FEATURE(kSyncJourney, base::FEATURE_DISABLED_BY_DEFAULT);
 
-BASE_FEATURE_WITH_COUNTRY_RESTRICTIONS(kSyncAutofillEntitySuppression,
-                                       base::FEATURE_ENABLED_FOR_COUNTRIES,
-                                       "us");
+BASE_FEATURE(kSyncAutofillEntitySuppression,
+             base::FEATURE_DISABLED_BY_DEFAULT);
 
 #if !BUILDFLAG(IS_CHROMEOS) && !BUILDFLAG(IS_IOS)
 BASE_FEATURE(kUnoPhase2FollowUp, base::FEATURE_ENABLED_BY_DEFAULT);
@@ -84,7 +83,8 @@ DEFINE_SYNC_AUTOFILL_AI_FEATURE(kSyncAccountSettings);
 DEFINE_SYNC_AUTOFILL_AI_FEATURE(kSyncAutofillValuable);
 #endif
 
-DEFINE_SYNC_AUTOFILL_AI_FEATURE(kSyncAutofillValuableMetadata);
+BASE_FEATURE(kSyncAutofillValuableMetadata,
+             base::FEATURE_DISABLED_BY_DEFAULT);
 
 DEFINE_SYNC_AUTOFILL_AI_FEATURE(kSyncWalletFlightReservations);
 
