#!/usr/bin/env python3
"""sumo/prep.py — prepare a synced Chromium tree for a Sumo build.

Prepares product "sumo" for one target OS (--os; Windows by default, cross-compiled from
WSL; a Mac build is prepped on the Mac) from the build library's config:

  1. resources         bos_build/config/copy_resources.yaml (product sumo, the target OS and CPU)
  2. chromium_replace  chromium_files/common + chromium_files/products/sumo
  3. string_replaces   the product's string replacements on Chromium's strings files, translations carried
  4. series_patches    series_patches/series + the build host's series.linux or series.macos
  5. patches           chromium_patches/ in sorted order (git apply, 3-way fallback)
  6. sumo overlay      sumo/overlay/ (Sumo-only new files, e.g. the Shields component)
  7. ui strings        sumo/ui_strings.py: "Chrome"/"Chromium" in Chromium's own strings -> Sumo (keep list),
                       translations carried (after the patches: their context lines say Chrome)
  8. shields vendor    sumo/stage-shields.sh (adblock-rust + deps from brave-core)
  9. bundled agent     checks the signed Sumo agent CRX is staged

Before any step, sumo/rename/sumoize.py checks that the repo carries Sumo names only
(--check) and that the staged agent CRX, server and onboarding bundle name no BrowserOS
(--dist): a BrowserOS string fails prep instead of shipping.

Staged and mtime-preserving: the steps run in a staging repo (<chromium root>/
.sumo-prep-stage) that holds only the files prep touches, starting from their pristine
HEAD content (--reset) or their current content. Then a file is written into the source
tree only where its bytes differ, and removed where the result no longer has it.
Unchanged files keep their mtime, so ninja rebuilds only real changes; a failing step
leaves the source tree as it was. A path an earlier prep wrote (manifest
<chromium root>/.sumo-prep-manifest) that nothing claims now goes back to pristine HEAD,
or is removed if prep created it: the file of a deleted patch, the old copy of a moved
overlay file.

--reset gives pristine source + prep: tracked files of src and of every nested repo as
at HEAD; untracked (not ignored) files removed, as `git clean -fd` would. Ignored
hook/CIPD downloads (third_party/llvm-build, node, ...) are kept: the old in-place reset
(`git clean -fdx` over third_party/) deleted them, clang included.

Before running: stage the server binary at
  resources/binaries/sumo_server/windows-x64/resources/bin/sumo_server.exe
and the agent CRX (build_sumo_agent.sh).

Usage: python3 sumo/prep.py [--src <chromium>/src] [--reset] [--dry-run] [--build-type release]
  --src defaults to $SUMO_CHROMIUM_SRC
"""
import argparse
import ast
import concurrent.futures
import filecmp
import glob
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent          # packages/browser
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "sumo"))
import ui_strings  # noqa: E402  (sumo/ui_strings.py: Sumo's name in Chromium's strings + their translations)
PRODUCT_ID = "sumo"
TARGET_OS, TARGET_ARCH = "windows", "x64"
PATCH_MARKERS = (".deleted", ".binary", ".rename")
PATCH_METADATA = {".features.yaml", ".store.yaml", "features.yaml", "store.yaml"}


def say(msg):
    print(f"[sumo-prep] {msg}", flush=True)


def input_files(root):
    """The files of an input folder, without the caches Python leaves beside a script it ran
    (a test that imports the What's New generator wrote one into the overlay)."""
    return sorted(p for p in root.rglob("*")
                  if p.is_file() and "__pycache__" not in p.parts and p.suffix != ".pyc")


def git(src, *args, check=True):
    r = subprocess.run(["git", *args], cwd=src, capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} failed:\n{r.stderr}")
    return r


def apply_patch(src, patch):
    # Already applied (a rerun without --reset): the tree holds the patch's result.
    if git(src, "apply", "--reverse", "--check", "--ignore-whitespace", "-p1",
           str(patch), check=False).returncode == 0:
        return True, ""
    base = ["apply", "--ignore-whitespace", "--whitespace=nowarn", "-p1", str(patch)]
    r = git(src, *base, check=False)
    if r.returncode != 0:
        # --3way implies --index, which refuses a file whose content differs from the index
        # ("does not match index"); earlier steps write the staging repo's files without
        # updating its index, so the patch's files are added first. The merge base is the
        # blob the patch's index line names, read through the staging repo's alternates.
        numstat = git(src, "apply", "--numstat", "-p1", str(patch), check=False).stdout
        paths = [l.split("\t", 2)[2] for l in numstat.splitlines() if l.count("\t") >= 2]
        present = [p for p in paths if (Path(src) / p).exists()]
        if present:
            git(src, "add", "-f", "--", *present, check=False)
        r = git(src, *base[:-1], "--3way", str(patch), check=False)
    return r.returncode == 0, r.stderr


def op_matches(op, build_type):
    def allowed(key, value):
        cond = op.get(key)
        if cond is None:
            return True
        return value in ([cond] if isinstance(cond, str) else cond)
    return (allowed("product", PRODUCT_ID) and allowed("os", TARGET_OS)
            and allowed("arch", TARGET_ARCH) and allowed("build_type", build_type))


def step_resources(src, build_type):
    import yaml
    ops = yaml.safe_load((ROOT / "bos_build/config/copy_resources.yaml").read_text())["copy_operations"]
    n = 0
    for op in ops:
        if not op_matches(op, build_type):
            continue
        source, dest, kind = op["source"], src / op["destination"], op.get("type", "file")
        matches = sorted(glob.glob(str(ROOT / source))) if kind == "files" else (
            [str(ROOT / source)] if (ROOT / source).exists() else [])
        if not matches:
            if op.get("required"):
                raise FileNotFoundError(f"required resource missing: {source} ({op['name']})")
            say(f"  skip (absent): {op['name']}")
            continue
        if kind == "directory":
            if op.get("clear_destination") and dest.exists():
                shutil.rmtree(dest)
            shutil.copytree(matches[0], dest, symlinks=True, dirs_exist_ok=True)
        else:
            for m in matches:
                target = dest if kind == "file" else dest / Path(m).name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(m, target)
        for ren in op.get("renames") or []:
            a, b = dest / ren["from"], dest / ren["to"]
            if a.exists():
                a.rename(b)
        n += 1
    say(f"resources: {n} copy operations")


def step_chromium_replace(src, build_type):
    n = 0
    for root in (ROOT / "chromium_files/common", ROOT / "chromium_files/products" / PRODUCT_ID):
        if not root.exists():
            continue
        for f in input_files(root):
            rel = f.relative_to(root)
            if f.suffix in (".debug", ".release"):
                if f.suffix != f".{build_type}":
                    continue
                rel = Path(str(rel).rsplit(".", 1)[0])
            elif f.with_suffix(f.suffix + f".{build_type}").exists():
                continue
            dst = src / rel
            if not dst.exists():
                raise FileNotFoundError(f"chromium_replace target missing in source: {rel}")
            shutil.copy2(f, dst)
            n += 1
    say(f"chromium_replace: {n} files")


def step_string_replaces(src, grit_dir):
    """The product strings (bos_build target_files, the product's patterns), and their translations carried to
    the new English (ui_strings.rename: grit keys a translation by the English text's fingerprint)."""
    from bos_build.products import PRODUCTS
    tree = ast.parse((ROOT / "bos_build/steps/resources/string_replaces.py").read_text())
    targets = next(ast.literal_eval(n.value) for n in tree.body
                   if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "target_files")
    files, rekeyed, changed = ui_strings.rename(src, ui_strings.PRODUCT_GRD, PRODUCTS[PRODUCT_ID].string_replacements,
                                                grit_dir, files=targets, keep=False)
    say(f"string_replaces: {files} product file(s); translations: {rekeyed} re-keyed, {changed} renamed")


def step_ui_strings(src, grit_dir):
    """Chromium's own strings that name Chrome/Chromium (sumo/ui_strings.py): after the patches, whose context
    lines in generated_resources.grd and settings_strings.grdp still say Chrome."""
    for grd in ui_strings.UI_GRDS:
        files, rekeyed, changed = ui_strings.rename(src, grd, ui_strings.UI_PATTERNS, grit_dir)
        say(f"ui_strings: {grd}: {files} file(s); translations: {rekeyed} re-keyed, {changed} renamed")


def series_list():
    # series.<os> holds fixes for the BUILD HOST, WSL or a Mac: series.windows (rc.exe
    # workarounds for native Windows builders, plus ungoogled's disabled
    # dangerous-download prompt) must not be applied.
    out = []
    for name in ("series", "series.macos" if sys.platform == "darwin" else "series.linux"):
        f = ROOT / "series_patches" / name
        if f.exists():
            for line in f.read_text().splitlines():
                line = line.split("#", 1)[0].strip()
                if line:
                    out.append(ROOT / "series_patches" / line)
    return out


def chromium_patch_list():
    d = ROOT / "chromium_patches"
    return sorted(p for p in input_files(d)
                  if not p.name.endswith(PATCH_MARKERS) and not p.name.startswith(".")
                  and str(p.relative_to(d)) not in PATCH_METADATA)


def step_patches(src, label, patches):
    failed = []
    for p in patches:
        ok, err = apply_patch(src, p)
        if not ok:
            failed.append((p, err))
    say(f"{label}: {len(patches) - len(failed)}/{len(patches)} applied")
    for p, err in failed:
        say(f"  FAILED {p.relative_to(ROOT)}\n{err.strip()}")
    return failed


def restart_changed_patches(stage, patches):
    """Incremental prep: the stage holds the last prep's result. A patch that is no longer
    applied as it is (changed or new) can't go on top of that result ("does not match
    index"): its files, and the files of every patch sharing one, start again from pristine
    HEAD before any step runs, as with --reset. Returns how many paths restarted."""
    paths_of = {p: patch_paths(p) for p in patches}
    dirty = set()
    for p in patches:
        if git(stage, "apply", "--reverse", "--check", "--ignore-whitespace", "-p1", str(p),
               check=False).returncode != 0:
            dirty |= paths_of[p]
    grew = bool(dirty)
    while grew:
        grew = False
        for paths in paths_of.values():
            if paths & dirty and not paths <= dirty:
                dirty |= paths
                grew = True
    return restart_paths(stage, dirty)


def restart_paths(stage, paths):
    """Put paths back as at pristine HEAD in the stage: tracked ones from the index, prep's own
    files absent. Returns how many were there to restart."""
    restarted = 0
    for rel in paths:
        f = stage / rel
        if f.is_symlink() or f.exists():
            f.unlink()
            restarted += 1
    if not restarted:
        return 0                      # only new files, absent already (make_stage)
    indexed = set(paths) & set(run_z(stage, "ls-files", "-z"))      # tracked by Chromium
    r = subprocess.run(["git", "checkout-index", "-f", "-q", "-z", "--stdin"], cwd=stage,
                       input="\0".join(sorted(indexed)).encode("utf-8", "surrogateescape"),
                       capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"checkout-index failed:\n{r.stderr.decode(errors='replace')}")
    return restarted


def step_overlay(src):
    overlay = ROOT / "sumo/overlay"
    n = 0
    for f in input_files(overlay):
        dst = src / f.relative_to(overlay)
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(f, dst)
        n += 1
    say(f"sumo overlay: {n} files")


def step_bundled_extensions(src):
    """Copy the signed agent CRX(s) built by build_sumo_agent.sh into the bundle
    and generate bundled_extensions.json from their real versions (as upstream's
    bundled_extensions step does for its downloaded CRXs)."""
    import json
    import zipfile
    from bos_build.products import PRODUCTS
    bundle = src / "chrome/browser/sumo/bundled_extensions"
    bundle.mkdir(parents=True, exist_ok=True)
    for old in bundle.glob("*.crx"):
        old.unlink()
    listing, problems = {}, []
    for ext_id, name in PRODUCTS[PRODUCT_ID].required_extension_ids:
        staged = ROOT / "resources/binaries/sumo_agent" / f"{ext_id}.crx"
        if not staged.exists():
            problems.append((staged, f"{name} CRX not built: run build_sumo_agent.sh"))
            continue
        shutil.copy2(staged, bundle / staged.name)
        with zipfile.ZipFile(staged) as z:
            version = json.loads(z.read("manifest.json"))["version"]
        listing[ext_id] = {"external_crx": staged.name, "external_version": version}
        say(f"bundled: {name} {ext_id} v{version}")
    (bundle / "bundled_extensions.json").write_text(json.dumps(listing, indent=2) + "\n")
    for p, msg in problems:
        say(f"  PROBLEM {p}: {msg}")
    return problems


def sumo_names_check():
    """sumoize --check on the repo and --dist on the staged built bundles (rename tier 1)."""
    tool = ROOT / "sumo/rename/sumoize.py"
    r = subprocess.run([sys.executable, str(tool), "--check", "-q"], capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout + r.stderr)
        sys.exit(f"prep FAILED: user-visible BrowserOS in the repo; run python3 {tool}")
    built = [p for p in (ROOT / "resources/binaries/sumo_agent").glob("*.crx")]
    built += [p for p in (ROOT / "resources/binaries/sumo_onboarding/resources",
                          *(ROOT / "resources/binaries/sumo_server").glob("*/resources/bin/sumo_server*"))
              if p.exists()]
    if built:
        r = subprocess.run([sys.executable, str(tool), "--dist", *map(str, built)],
                           capture_output=True, text=True)
        if r.returncode != 0:
            print(r.stdout + r.stderr)
            sys.exit("prep FAILED: a staged bundle names BrowserOS; rebuild it (build_sumo_agent.sh --server)")
    say(f"sumo names: repo and {len(built)} staged bundle(s) clean")


# --- staging: what prep touches, the staging repo, and the sync back -----------------

STAGE_NAME = ".sumo-prep-stage"
MANIFEST_NAME = ".sumo-prep-manifest"
RUST_DIR = "third_party/rust/"                 # stage-shields edits BUILD.gn files here
BUNDLE_DIR = "chrome/browser/sumo/bundled_extensions/"
BRAVE_DIR = "brave/"                           # stage-shields' vendor tree (untracked)


def run_z(cwd, *args):
    """git output split on NUL (for -z listings)."""
    r = subprocess.run(["git", *args], cwd=cwd, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)} in {cwd} failed:\n{r.stderr.decode(errors='replace')}")
    return [x for x in r.stdout.decode("utf-8", "surrogateescape").split("\0") if x]


def nested_repos(src):
    """Checked-out nested repos under src (submodules, recursively, and gclient deps),
    longest path first so the first prefix match is a path's owner."""
    found = set()

    def scan(rel):
        gm = (src / rel / ".gitmodules") if rel else (src / ".gitmodules")
        if not gm.exists():
            return
        r = subprocess.run(["git", "config", "-f", str(gm), "--get-regexp", r"^submodule\..*\.path$"],
                           capture_output=True, text=True)
        for line in r.stdout.splitlines():
            sub = line.split(" ", 1)[1].strip()
            sub = f"{rel}/{sub}" if rel else sub
            if sub not in found and (src / sub / ".git").exists():
                found.add(sub)
                scan(sub)

    scan("")
    entries = src.parent / ".gclient_entries"
    if entries.exists():
        for node in ast.parse(entries.read_text()).body:
            if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "entries" for t in node.targets):
                for name in ast.literal_eval(node.value):
                    if name.startswith("src/") and (src / name[4:] / ".git").exists():
                        found.add(name[4:])
    return sorted(found, key=len, reverse=True)


def owner_of(rel, repos):
    for r in repos:
        if rel.startswith(r + "/"):
            return r
    return ""


def patch_paths(patch):
    """Paths a patch reads or writes (after -p1)."""
    def strip1(p):
        p = p.split("\t")[0].strip()
        if p.startswith('"') and p.endswith('"'):
            p = ast.literal_eval(p)
        return None if p == "/dev/null" else p.split("/", 1)[-1]
    out = set()
    lines = patch.read_bytes().decode("utf-8", "surrogateescape").splitlines()
    for i, line in enumerate(lines):
        if line.startswith("diff --git a/") and " b/" in line:
            out.add(line[len("diff --git a/"):line.rindex(" b/")])
            out.add(line[line.rindex(" b/") + 3:])
        elif line.startswith(("rename from ", "rename to ", "copy from ", "copy to ")):
            out.add(line.split(" ", 2)[2])
        elif (line.startswith("--- ") and i + 2 < len(lines) and lines[i + 1].startswith("+++ ")
              and lines[i + 2].startswith("@@")):
            out.update(x for x in (strip1(line[4:]), strip1(lines[i + 1][4:])) if x)
    return out


def files_under(root, rel_dir):
    """Files (and symlinks) under root/rel_dir, as paths relative to root; nested repos
    are not entered."""
    base = root / rel_dir
    out = []
    if not base.is_dir():
        return out
    for dp, dns, fns in os.walk(base):
        dns[:] = [d for d in dns if d != ".git" and not (Path(dp) / d / ".git").exists()]
        for n in fns + [d for d in dns if (Path(dp) / d).is_symlink()]:
            out.append(str((Path(dp) / n).relative_to(root)))
    return out


def resource_targets(src, build_type):
    """(files, dirs) prep's resource step writes, relative to src."""
    import yaml
    ops = yaml.safe_load((ROOT / "bos_build/config/copy_resources.yaml").read_text())["copy_operations"]
    files, dirs = set(), set()
    for op in ops:
        if not op_matches(op, build_type):
            continue
        kind, dest = op.get("type", "file"), op["destination"].rstrip("/")
        if kind == "directory":
            dirs.add(dest + "/")
        elif kind == "files":
            files.update(f"{dest}/{Path(m).name}" for m in glob.glob(str(ROOT / op["source"])))
        else:
            files.add(dest)
    return files, dirs


def wanted_paths(src, repos, build_type, reset):
    """The files prep reads or writes, plus (with --reset) everything a reset reverts or removes."""
    exact = set()
    for patch in series_list() + chromium_patch_list():
        exact |= patch_paths(patch)
    for root in (ROOT / "chromium_files/common", ROOT / "chromium_files/products" / PRODUCT_ID):
        if root.exists():
            for f in input_files(root):
                if f.is_file():
                    rel = str(f.relative_to(root))
                    exact.add(rel.rsplit(".", 1)[0] if f.suffix in (".debug", ".release") else rel)
    tree = ast.parse((ROOT / "bos_build/steps/resources/string_replaces.py").read_text())
    exact.update(next(ast.literal_eval(n.value) for n in tree.body
                      if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "target_files"))
    exact |= ui_strings.owned_files(src)       # the strings files and translations ui_strings rewrites
    overlay = ROOT / "sumo/overlay"
    exact.update(str(f.relative_to(overlay)) for f in input_files(overlay))
    res_files, res_dirs = resource_targets(src, build_type)
    exact |= res_files
    dirs = res_dirs | {BUNDLE_DIR, BRAVE_DIR}
    for d in dirs:                        # prep owns these dirs: whatever is there now
        exact.update(files_under(src, d))
    reset_paths = set()
    if reset:
        def dirty(rel):
            d = src / rel if rel else src
            pre = rel + "/" if rel else ""
            mod = run_z(d, "diff", "--name-only", "-z", "--no-renames", "--ignore-submodules=all", "HEAD")
            # Untracked files are removed only in src itself. Inside dependency repos they
            # are other DEPS downloads nested in them (e.g. third_party/gperf/cipd, the gperf
            # binary blink's codegen runs), which nothing re-fetches after a prep reset.
            # Sumo's patches never add files there.
            new = [] if rel else run_z(d, "ls-files", "-z", "--others", "--exclude-standard")
            return [pre + x for x in mod + new if not x.endswith("/")]
        with concurrent.futures.ThreadPoolExecutor(8) as ex:
            for paths in ex.map(dirty, [""] + repos):
                reset_paths.update(paths)
    else:                                 # stage-shields resets third_party/rust from the index
        exact.update(x for x in run_z(src, "diff", "--name-only", "-z", "HEAD", "--", RUST_DIR))
    # Paths an earlier prep wrote that nothing claims now: back to pristine HEAD (restart_paths)
    # or removed if prep created them (sync_stage).
    manifest = src.parent / MANIFEST_NAME
    earlier = set(l for l in manifest.read_text().splitlines() if l) if manifest.exists() else set()
    dropped = earlier - exact - reset_paths
    return exact | reset_paths | earlier, dirs, len(reset_paths), dropped, exact


def tracked_entries(src, repos, wanted, dirs):
    """(mode, sha, path) at HEAD for every wanted path that is tracked, plus every BUILD.gn
    under third_party/rust; blobs are read through the staging repo's alternates."""
    by_owner = {}
    for rel in wanted:
        by_owner.setdefault(owner_of(rel, repos), set()).add(rel)
    by_owner.setdefault("", set())
    entries, objdirs = [], []
    for own, rels in by_owner.items():
        repo = src / own if own else src
        pre = own + "/" if own else ""
        objdirs.append(subprocess.run(["git", "rev-parse", "--path-format=absolute", "--git-path", "objects"],
                                      cwd=repo, capture_output=True, text=True, check=True).stdout.strip())
        own_dirs = tuple(d[len(pre):] for d in dirs if d.startswith(pre))
        for item in run_z(repo, "ls-tree", "-r", "-z", "--full-tree", "HEAD"):
            meta, path = item.split("\t", 1)
            mode, kind, sha = meta.split()
            if kind != "blob":
                continue
            rel = pre + path
            if (rel in rels or (own_dirs and path.startswith(own_dirs))
                    or (not own and path.startswith(RUST_DIR) and path.endswith("/BUILD.gn"))):
                entries.append((mode, sha, rel))
    return entries, objdirs


def make_stage(stage, src, wanted, entries, objdirs, reset):
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    git(stage, "init", "-q")
    git(stage, "config", "core.autocrlf", "false")
    (stage / ".git/objects/info").mkdir(parents=True, exist_ok=True)
    (stage / ".git/objects/info/alternates").write_text("\n".join(objdirs) + "\n")
    info = "".join(f"{m} {s}\t{p}\0" for m, s, p in entries).encode("utf-8", "surrogateescape")
    r = subprocess.run(["git", "update-index", "--add", "-z", "--index-info"], cwd=stage, input=info,
                       capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(f"staging index failed:\n{r.stderr.decode(errors='replace')}")
    if reset:
        git(stage, "checkout-index", "-a", "-f", "-q")       # pristine HEAD content
        return
    tracked = {p for _, _, p in entries}
    for rel in wanted:                                       # current content
        # A file no Chromium repo tracks is prep's own output (a patch's new file, a copy): it
        # starts absent and is made again, as with --reset. Its old copy would make a changed
        # creation patch fail ("does not exist in index"). Unchanged results keep their mtimes
        # (sync_stage compares content).
        if rel not in tracked:
            continue
        s, d = src / rel, stage / rel
        if d.is_symlink() or d.exists():
            d.unlink()
        if s.is_symlink():
            d.parent.mkdir(parents=True, exist_ok=True)
            os.symlink(os.readlink(s), d)
        elif s.is_file():
            d.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(s, d)


def same_file(a, b):
    if a.is_symlink() or b.is_symlink():
        return a.is_symlink() and b.is_symlink() and os.readlink(a) == os.readlink(b)
    return b.is_file() and filecmp.cmp(a, b, shallow=False)


def sync_stage(stage, src, wanted, tracked, dry_run):
    """Make src match the staging result over the managed paths, writing only real changes."""
    result = set(files_under(stage, ""))
    written, removed, same = [], [], 0
    for rel in sorted(wanted | result):
        s, d = stage / rel, src / rel
        if rel in result:
            if same_file(s, d):
                same += 1
                continue
            written.append(rel)
            if dry_run:
                continue
            d.parent.mkdir(parents=True, exist_ok=True)
            if s.is_symlink():
                if d.is_symlink() or d.is_file():
                    d.unlink()
                os.symlink(os.readlink(s), d)
                continue
            # Keep an existing file's mode; a new file takes the staged (git) mode.
            mode = (d if d.is_file() and not d.is_symlink() else s).stat().st_mode & 0o7777
            if d.is_symlink():
                d.unlink()
            tmp = d.parent / f".{d.name}.sumo-prep-tmp"
            shutil.copyfile(s, tmp)                          # new mtime: ninja sees the change
            os.chmod(tmp, mode)
            os.replace(tmp, d)
        elif d.is_symlink() or d.is_file():
            removed.append(rel)
            if dry_run:
                continue
            d.unlink()
            parent = d.parent
            while parent != src and parent.is_dir() and not any(parent.iterdir()):
                parent.rmdir()
                parent = parent.parent
    return written, removed, same, sorted(result)


def check_command_ids(src):
    """Two commands with one id run each other's code. Chromium adds ids at the end of its blocks
    (160 took 40306/40307, which Sumo used): Sumo's own ids live at 45000-45999, and any duplicate
    fails prep here instead of hours into the build."""
    seen, failed = {}, []
    text = (src / "chrome/app/chrome_command_ids.h").read_text()
    for name, value in re.findall(r"^#define (IDC_\w+)\s+(\d+)\b", text, re.M):
        if value in seen:
            failed.append((name, f"command id {value} is also {seen[value]}"))
            say(f"command ids: {name} and {seen[value]} are both {value} (chrome/app/chrome_command_ids.h)")
        seen.setdefault(value, name)
    return failed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=os.environ.get("SUMO_CHROMIUM_SRC"),
                    required=not os.environ.get("SUMO_CHROMIUM_SRC"))
    ap.add_argument("--stage", help=f"staging dir (default <chromium root>/{STAGE_NAME})")
    ap.add_argument("--reset", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="report what would change; touch nothing")
    ap.add_argument("--build-type", default="release", choices=("release", "debug"))
    ap.add_argument("--skip-shields", action="store_true")
    # The tree serves one target OS at a time (some resources share a destination); the
    # prep stamp records which (prep-stamp.sh), so switching OS preps again.
    # android: arm64; no desktop binary (server, Tor, Link) has an android rule, so none is copied.
    ap.add_argument("--os", default=os.environ.get("SUMO_TARGET_OS", "windows"),
                    choices=("windows", "linux", "macos", "android"))
    ap.add_argument("--arch", default=os.environ.get("SUMO_TARGET_ARCH"), choices=("x64", "arm64"),
                    help="the target CPU (default x64, Android arm64): its tor, sumo-link and agent server")
    a = ap.parse_args()
    global TARGET_OS, TARGET_ARCH
    TARGET_OS = a.os
    TARGET_ARCH = a.arch or ("arm64" if a.os == "android" else "x64")
    src = Path(a.src).resolve()
    stage = Path(a.stage) if a.stage else src.parent / STAGE_NAME
    t0 = time.time()

    want = dict(l.split("=") for l in (ROOT / "CHROMIUM_VERSION").read_text().split())
    have = dict(l.split("=") for l in (src / "chrome/VERSION").read_text().split())
    # MINOR is Sumo's release field: an official build writes its release number there (sumo-paths.sh
    # sumo_set_release_minor); the Chromium version is the other three parts.
    have["MINOR"] = want.get("MINOR", "0")
    if want != have:
        sys.exit(f"Chromium source is {have}, CHROMIUM_VERSION wants {want}: run sync-chromium.sh first")

    sumo_names_check()
    repos = nested_repos(src)
    wanted, dirs, n_reset, dropped, claimed = wanted_paths(src, repos, a.build_type, a.reset)
    entries, objdirs = tracked_entries(src, repos, wanted, dirs)
    tracked = {p for _, _, p in entries}
    wanted |= tracked
    say(f"staging {len(wanted)} paths ({len(tracked)} tracked; {n_reset} from the reset scan) "
        f"in {stage}{' from pristine HEAD' if a.reset else ''} for {TARGET_OS} {TARGET_ARCH}")
    make_stage(stage, src, wanted, entries, objdirs, a.reset)
    if not a.reset:
        n = restart_changed_patches(stage, series_list() + chromium_patch_list())
        if n:
            say(f"{n} path(s) of changed patches restart from pristine HEAD")
        n = restart_paths(stage, dropped)
        if n:
            say(f"{n} path(s) no input claims any more go back to pristine HEAD")

    step_resources(stage, a.build_type)
    step_chromium_replace(stage, a.build_type)
    step_string_replaces(stage, src / "tools/grit")
    failed = step_patches(stage, "series_patches", series_list())
    failed += step_patches(stage, "chromium_patches", chromium_patch_list())
    step_overlay(stage)
    step_ui_strings(stage, src / "tools/grit")
    if not a.skip_shields:
        subprocess.run(["bash", str(ROOT / "sumo/stage-shields.sh")], check=True,
                       env={**os.environ, "SUMO_CHROMIUM_SRC": str(stage)})
    failed += step_bundled_extensions(stage)
    failed += check_command_ids(stage)
    if failed:
        sys.exit(f"prep FAILED: {len(failed)} problem(s) above; source tree untouched (stage kept: {stage})")

    written, removed, same, owned = sync_stage(stage, src, wanted, tracked, a.dry_run)
    verb = "would write" if a.dry_run else "wrote"
    say(f"sync: {verb} {len(written)}, {'would remove' if a.dry_run else 'removed'} {len(removed)}, "
        f"unchanged {same} (mtimes kept)")
    for label, items in (("write", written), ("remove", removed)):
        for rel in items[:40]:
            say(f"  {label} {rel}")
        if len(items) > 40:
            say(f"  ... {len(items) - 40} more")
    if a.dry_run:
        say(f"dry run: source tree untouched (stage kept: {stage})")
        return
    # The manifest: what prep owns now, i.e. what an input claims or prep created (not what
    # only a --reset scan brought back to HEAD, nor what went back to HEAD just now).
    owned = [r for r in owned if (r in claimed or r not in tracked) and r not in dropped]
    (src.parent / MANIFEST_NAME).write_text("".join(r + "\n" for r in owned))
    shutil.rmtree(stage)
    say(f"prep OK ({time.time() - t0:.0f} s)")


if __name__ == "__main__":
    main()
