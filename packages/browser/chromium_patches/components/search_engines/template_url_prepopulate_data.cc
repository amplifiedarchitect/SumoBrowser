diff --git a/components/search_engines/template_url_prepopulate_data.cc b/components/search_engines/template_url_prepopulate_data.cc
index 24e8f47c00242496ed23a0f4c290c3aed8576d46..b401ab184d197343e58f0a1d6db3a954cc0544a1 100644
--- a/components/search_engines/template_url_prepopulate_data.cc
+++ b/components/search_engines/template_url_prepopulate_data.cc
@@ -294,8 +294,9 @@ std::unique_ptr<TemplateURLData> GetPrepopulatedFallbackSearch(
     PrefService& prefs,
     const std::vector<raw_ptr<const PrepopulatedEngine>>&
         regional_prepopulated_engines) {
+  // Sumo: default to Brave Search (id 109) where prepopulated; else first.
   return PrepopulatedEngineToTemplateURLData(
-      FindPrepopulatedEngineInternal(regional_prepopulated_engines, google.id,
+      FindPrepopulatedEngineInternal(regional_prepopulated_engines, brave.id,
                                      /*use_first_as_fallback=*/true));
 }
 
