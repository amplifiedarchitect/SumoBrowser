diff --git a/build/toolchain/win/setup_toolchain.py b/build/toolchain/win/setup_toolchain.py
index 34be00a458a4d52808c6df3b6267c530ec82183c..f47d7459b1e78f12d89066ea4277dd13244a9991 100644
--- a/build/toolchain/win/setup_toolchain.py
+++ b/build/toolchain/win/setup_toolchain.py
@@ -26,6 +26,16 @@ MSVC_DIR = re.compile('^.*/VC/Tools/MSVC/[^/]+/include$')
 WINDOWS_KITS_DIR = re.compile(r'^(.*/Windows Kits/\d+/Include/[^/]+)/.*')
 
 
+def _WinPathToWsl(p):
+    """Sumo WSL cross-compile helper (KEEP ACROSS REBASES): convert a Windows
+    path (C:\\foo\\bar) to its WSL path (/mnt/c/foo/bar), so clang-cl/lld-link
+    (Linux binaries) can read the MSVC/SDK headers and libs over /mnt/c."""
+    m = re.match(r'^([A-Za-z]):[\\/](.*)$', p)
+    if not m:
+        return p.replace('\\', '/')
+    return '/mnt/' + m.group(1).lower() + '/' + m.group(2).replace('\\', '/')
+
+
 def _ExtractImportantEnvironment(output_of_set):
     """Extracts environment variables required for the toolchain to run from
     a textual dump output by the cmd.exe 'set' command."""
@@ -55,12 +65,25 @@ def _ExtractImportantEnvironment(output_of_set):
             if re.match(envvar + '=', line.lower()):
                 var, setting = line.split('=', 1)
                 if envvar == 'path':
+                    # Sumo WSL patch (KEEP ACROSS REBASES): vcvarsall PATH is a
+                    # ';'-separated list of Windows paths; convert to /mnt/c and
+                    # re-join with the host separator so the cl.exe lookup and
+                    # the build-time env work on Linux.
+                    if sys.platform.startswith('linux'):
+                        setting = os.pathsep.join(
+                            _WinPathToWsl(part) for part in setting.split(';') if part)
                     # Our own rules and actions in Chromium rely on python being in the
                     # path. Add the path to this python here so that if it's not in the
                     # path when ninja is run later, python will still be found.
                     setting = (
                         os.path.dirname(sys.executable) + os.pathsep + setting
                     )
+                if envvar in ['include', 'lib', 'libpath']:
+                    # Sumo WSL patch (KEEP ACROSS REBASES): clang-cl/lld-link are
+                    # Linux binaries here and read headers/libs over /mnt/c.
+                    if sys.platform.startswith('linux'):
+                        setting = ';'.join(
+                            _WinPathToWsl(part) for part in setting.split(';') if part)
                 if envvar in ['include', 'lib']:
                     # Make sure that the include and lib paths point to directories that
                     # exist. This ensures a (relatively) clear error message if the
@@ -98,6 +121,31 @@ def _DetectVisualStudioPath():
 def _LoadEnvFromBat(args):
     """Given a bat command, runs it and returns env vars set by it."""
     args = args[:]
+    # Sumo WSL cross-compile patch (KEEP ACROSS REBASES): from WSL the toolchain
+    # bat is a Windows batch file under /mnt/c that /bin/sh cannot run, so write
+    # a tiny wrapper .bat on a Windows-visible drive and run it through cmd.exe
+    # (a wrapper avoids cmd.exe quoting trouble with "Program Files (x86)").
+    if sys.platform.startswith('linux') and args and str(args[0]).lower().endswith(
+            ('.bat', '.cmd')):
+        import tempfile
+        win_bat = subprocess.check_output(['wslpath', '-w', args[0]]).decode().strip()
+        rest = ' '.join(str(a) for a in args[1:])
+        wrap_dir = os.path.dirname(os.path.abspath(__file__))
+        fd, wrap = tempfile.mkstemp(suffix='.bat', dir=wrap_dir)
+        try:
+            with os.fdopen(fd, 'w') as f:
+                f.write('@echo off\r\ncall "%s" %s\r\nset\r\n' % (win_bat, rest))
+            win_wrap = subprocess.check_output(['wslpath', '-w', wrap]).decode().strip()
+            popen = subprocess.Popen(['cmd.exe', '/c', win_wrap],
+                                     stdout=subprocess.PIPE,
+                                     stderr=subprocess.STDOUT)
+            variables, _ = popen.communicate()
+        finally:
+            os.unlink(wrap)
+        if popen.returncode != 0:
+            raise Exception('"%s" failed with error %d' % (args, popen.returncode))
+        return variables.decode(errors='ignore')
+
     args.extend(('&&', 'set'))
     popen = subprocess.Popen(
         args, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT
@@ -207,6 +255,12 @@ def _LoadToolchainEnv(cpu, toolchain_root, sdk_dir, target_store):
         # building with a new and untested SDK. This should stay in sync with the
         # packaged toolchain in build/vs_toolchain.py.
         args.append(SDK_VERSION)
+        # Sumo WSL patch (KEEP ACROSS REBASES): pin the MSVC toolset via
+        # -vcvars_ver (env VCVARS_VER, e.g. 14.44) so a too-new toolset isn't
+        # picked up. No-op if VCVARS_VER is unset.
+        _vcvars_ver = os.environ.get('VCVARS_VER')
+        if _vcvars_ver:
+            args.append('-vcvars_ver=' + _vcvars_ver)
         variables = _LoadEnvFromBat(args)
     return _ExtractImportantEnvironment(variables)
 
