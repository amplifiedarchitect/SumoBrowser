diff --git a/chrome/browser/ui/webui/ntp/ntp_resource_cache.h b/chrome/browser/ui/webui/ntp/ntp_resource_cache.h
index 89000955f4170dc3af837ee4f11ac379c8cf6913..045d9884f52b327d44695f71b39480177c775eed 100644
--- a/chrome/browser/ui/webui/ntp/ntp_resource_cache.h
+++ b/chrome/browser/ui/webui/ntp/ntp_resource_cache.h
@@ -50,6 +50,8 @@ class NTPResourceCache : public ThemeServiceObserver,
     INCOGNITO,
     GUEST,
     ISOLATED,
+    // Sumo: a Tor window (chrome/browser/sumo_tor).
+    TOR,
     // The OTR profile that is not used for Incognito or Guest windows.
     NON_PRIMARY_OTR,
   };
@@ -90,6 +92,7 @@ class NTPResourceCache : public ThemeServiceObserver,
   void CreateNewTabIncognitoCSS(const content::WebContents::Getter& wc_getter);
 
   void CreateNewTabIsolatedHTML(const content::WebContents::Getter& wc_getter);
+  void CreateNewTabTorHTML(const content::WebContents::Getter& wc_getter);
   void CreateNewTabIsolatedCSS(const content::WebContents::Getter& wc_getter);
 
   void CreateNewTabGuestHTML();
@@ -101,6 +104,7 @@ class NTPResourceCache : public ThemeServiceObserver,
   scoped_refptr<base::RefCountedMemory> new_tab_incognito_html_;
   scoped_refptr<base::RefCountedMemory> new_tab_incognito_css_;
   scoped_refptr<base::RefCountedMemory> new_tab_isolated_html_;
+  scoped_refptr<base::RefCountedMemory> new_tab_tor_html_;
   scoped_refptr<base::RefCountedMemory> new_tab_isolated_css_;
   scoped_refptr<base::RefCountedMemory> new_tab_non_primary_otr_html_;
 
