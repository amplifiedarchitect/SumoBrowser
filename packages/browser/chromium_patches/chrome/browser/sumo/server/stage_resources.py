diff --git a/chrome/browser/sumo/server/stage_resources.py b/chrome/browser/sumo/server/stage_resources.py
new file mode 100644
index 0000000000000000000000000000000000000000..63b823e140ff9c2fbd2d254caae1e4d9ddede159
--- /dev/null
+++ b/chrome/browser/sumo/server/stage_resources.py
@@ -0,0 +1,45 @@
+#!/usr/bin/env python3
+# Copyright 2026 The Chromium Authors
+# Use of this source code is governed by a BSD-style license that can be
+# found in the LICENSE file.
+
+"""Copies the assistant engine's resources/ into the build output.
+
+GN's copy() of a directory watches only the directory itself, so a new engine
+inside it was missed and the installer packed the previous one. This copies the
+files, removes the ones that are gone, and lists every source file in a depfile.
+"""
+
+import argparse
+import os
+import shutil
+
+
+def main():
+  parser = argparse.ArgumentParser()
+  parser.add_argument("--source", required=True)
+  parser.add_argument("--dest", required=True)
+  parser.add_argument("--stamp", required=True)
+  parser.add_argument("--depfile", required=True)
+  args = parser.parse_args()
+
+  sources = []
+  for folder, _, names in os.walk(args.source):
+    sources += [os.path.join(folder, name) for name in names]
+  sources.sort()
+
+  shutil.rmtree(args.dest, ignore_errors=True)
+  for source in sources:
+    dest = os.path.join(args.dest, os.path.relpath(source, args.source))
+    os.makedirs(os.path.dirname(dest), exist_ok=True)
+    shutil.copy2(source, dest)
+
+  with open(args.depfile, "w", newline="\n") as f:
+    paths = [s.replace("\\", "/").replace(" ", "\\ ") for s in sources]
+    f.write(f"{args.stamp}: {' '.join(paths)}\n")
+  with open(args.stamp, "w") as f:
+    f.write("")
+
+
+if __name__ == "__main__":
+  main()
