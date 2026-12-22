diff --git a/components/tracing/common/etw_stack_sampling_win.cc b/components/tracing/common/etw_stack_sampling_win.cc
index cb5977bf179d397cf33863c6d2cd2579bcd7db11..640effd16e5a871aa44b45a555771c552e910ebe 100644
--- a/components/tracing/common/etw_stack_sampling_win.cc
+++ b/components/tracing/common/etw_stack_sampling_win.cc
@@ -29,7 +29,7 @@ namespace {
 // Images whose functions should be symbolized in ETW call stacks, and the
 // directory where each is expected to be.
 constexpr std::pair<const wchar_t*, int> kImagesOfInterest[] = {
-    {L"chrome.exe", base::DIR_EXE},        {L"chrome.dll", base::DIR_MODULE},
+    {L"sumo.exe", base::DIR_EXE},        {L"chrome.dll", base::DIR_MODULE},
     {L"dxcompiler.dll", base::DIR_MODULE}, {L"dxil.dll", base::DIR_MODULE},
     {L"libEGL.dll", base::DIR_MODULE},     {L"libGLESv2.dll", base::DIR_MODULE},
     {L"vulkan-1.dll", base::DIR_MODULE},   {L"advapi32.dll", base::DIR_SYSTEM},
