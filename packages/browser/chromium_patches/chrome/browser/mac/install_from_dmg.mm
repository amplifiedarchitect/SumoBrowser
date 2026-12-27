diff --git a/chrome/browser/mac/install_from_dmg.mm b/chrome/browser/mac/install_from_dmg.mm
index b822ec667f7a05b75312e275c7d3af0acf75d6c3..e560534ac9f94ed3c4fd898d8eca046d6c2cbe56 100644
--- a/chrome/browser/mac/install_from_dmg.mm
+++ b/chrome/browser/mac/install_from_dmg.mm
@@ -37,6 +37,7 @@
 #include "base/memory/scoped_policy.h"
 #include "base/strings/strcat.h"
 #include "base/strings/string_util.h"
+#include "base/strings/string_view_util.h"
 #include "base/strings/sys_string_conversions.h"
 #import "chrome/browser/mac/dock.h"
 #include "chrome/browser/mac/relauncher.h"
@@ -165,7 +166,25 @@ bool MediaResidesOnDiskImage(base::mac::ScopedIOObject<io_service_t> media,
     return true;
   }
 
-  return false;
+  // macOS still mounts some images with its older driver, whose "image-path" is
+  // the file's path as data.
+  base::mac::ScopedIOObject<io_service_t> hdix_drive =
+      GetDiskImageAncestorForMedia("IOHDIXHDDrive", media);
+  if (!hdix_drive) {
+    return false;
+  }
+  if (image_path) {
+    base::apple::ScopedCFTypeRef<CFTypeRef> path(
+        IORegistryEntryCreateCFProperty(hdix_drive.get(), CFSTR("image-path"),
+                                        /*allocator=*/nullptr,
+                                        /*options=*/0));
+    if (CFDataRef data = base::apple::CFCast<CFDataRef>(path.get())) {
+      *image_path = base::as_string_view(base::apple::CFDataToSpan(data));
+    } else {
+      LOG(ERROR) << "IORegistryEntryCreateCFProperty failed for image-path";
+    }
+  }
+  return true;
 }
 
 // Returns `kRunningFromDiskImage` if `path` is located on a read-only
@@ -355,6 +374,17 @@ bool LaunchInstalledApp(NSString* installed_path,
                                                      relauncher_args, args);
 }
 
+// Opens the Sumo at `installed_path`, whatever its version: it updates itself.
+bool OpenInstalledApp(NSString* installed_path) {
+  NSTask* open = [NSTask
+      launchedTaskWithExecutableURL:[NSURL fileURLWithPath:@"/usr/bin/open"]
+                          arguments:@[ @"-n", installed_path ]
+                              error:nil
+                 terminationHandler:nil];
+  [open waitUntilExit];
+  return open && open.terminationStatus == 0;
+}
+
 void ShowErrorDialog() {
   NSString* title =
       l10n_util::GetNSStringWithFixup(IDS_INSTALL_FROM_DMG_ERROR_TITLE);
@@ -413,9 +443,8 @@ bool MaybeInstallFromDiskImage() {
         [application_directory stringByAppendingPathComponent:application_name];
 
     if ([file_manager fileExistsAtPath:target_path]) {
-      VLOG(1) << "Something already exists at "
-              << base::SysNSStringToUTF8(target_path);
-      return false;
+      // Sumo is installed: open that one, never a second one from the image.
+      return OpenInstalledApp(target_path);
     }
 
     NSURL* installer_url =
@@ -614,7 +643,8 @@ void EjectAndTrashDiskImage(const std::string& dmg_bsd_device_name) {
   // Make sure the device is a disk image, and get the path to its disk image
   // file.
   std::string disk_image_path;
-  if (!MediaResidesOnDiskImage(media, &disk_image_path)) {
+  if (!MediaResidesOnDiskImage(media, &disk_image_path) ||
+      disk_image_path.empty()) {
     LOG(ERROR) << "MediaResidesOnDiskImage";
     return;
   }
