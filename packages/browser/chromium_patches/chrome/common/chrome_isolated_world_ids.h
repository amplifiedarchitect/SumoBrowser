diff --git a/chrome/common/chrome_isolated_world_ids.h b/chrome/common/chrome_isolated_world_ids.h
index d158c41755525e61e08bfa2494cde25923a4e644..b5bbbfbcd5c6375959931b669efcb9a6661bddf2 100644
--- a/chrome/common/chrome_isolated_world_ids.h
+++ b/chrome/common/chrome_isolated_world_ids.h
@@ -22,6 +22,11 @@ enum ChromeIsolatedWorldIDs {
   // Isolated world ID for Chrome Actor.
   ISOLATED_WORLD_ID_ACTOR,
 
+  // Isolated world ID for Sumo Shields cosmetic/scriptlet injection. Used only
+  // as the vehicle that appends a <script> element; the scriptlets themselves
+  // run in the page's main world.
+  ISOLATED_WORLD_ID_SUMO_SHIELDS,
+
 #if BUILDFLAG(IS_MAC)
   // Isolated world ID for AppleScript.
   ISOLATED_WORLD_ID_APPLESCRIPT,
