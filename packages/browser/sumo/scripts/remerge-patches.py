#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""remerge-patches.py — carry Sumo's Chromium patch deltas onto a new upstream base.

Git cannot merge a patch file when both sides changed it: the conflict lands inside
diff text. This tool merges at the SOURCE level instead. For each Chromium file F that
Sumo patches:

    base   = pristine(old Chromium) + upstream's old patch for F
    ours   = pristine(old Chromium) + Sumo's patch for F
    theirs = pristine(new Chromium) + upstream's new patch for F
    merged = git merge-file(ours, base, theirs)
    new patch = diff(pristine(new Chromium), merged)

A missing patch means "pristine" on that side (Sumo-only patch, or upstream deleted it).
Clean merges are written straight into the target worktree's chromium_patches/.
Conflicts are written with markers to <out>/conflicts/F for hand resolution, then
`--finish F` turns the resolved file into its patch.

Usage (Chromium 148 -> 155 example):
  remerge-patches.py --sumo-ref sumo-148-final --upstream-ref origin/main \
      --old-tag 148.0.7778.97 --new-tag 155.0.8059.26
  remerge-patches.py --new-tag 155.0.8059.26 --finish chrome/browser/foo.cc
"""
import argparse
import os
import subprocess
import sys
import tempfile
from pathlib import Path

BROWSER = Path(__file__).resolve().parents[4]   # the browser repo (packages/browser/sumo/scripts)


def _layout(name):
    """A value of the build layout (sumo-paths.sh, same folder)."""
    if os.environ.get(name):
        return os.environ[name]
    return subprocess.run(["bash", "-c", f'source "$0" && printf %s "${name}"',
                           str(Path(__file__).with_name("sumo-paths.sh"))],
                          capture_output=True, text=True, check=True).stdout


CHROMIUM = Path(os.environ.get("SUMO_CHROMIUM_SRC") or _layout("CHROMIUM_SRC"))
LOGS = Path(_layout("SUMO_LOGS"))
PATCH_DIR = "packages/browser/chromium_patches"


def git(repo, *args, input=None, check=True):
    r = subprocess.run(["git", "-C", str(repo), *args], input=input,
                       capture_output=True, check=False)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.decode(errors='replace')}")
    return r


def blob(repo, ref, path):
    """Return bytes of ref:path, or None if absent."""
    r = git(repo, "cat-file", "-e", f"{ref}:{path}", check=False)
    if r.returncode != 0:
        return None
    return git(repo, "show", f"{ref}:{path}").stdout


def chromium_blob(ref, rel):
    """Pristine Chromium file at a version tag, following gitlinks into DEPS repos
    (e.g. third_party/search_engines_data), fetching the pinned commit if absent."""
    b = blob(CHROMIUM, ref, rel)
    if b is not None:
        return b
    parts = rel.split("/")
    for i in range(len(parts) - 1, 0, -1):
        prefix = "/".join(parts[:i])
        out = git(CHROMIUM, "ls-tree", ref, prefix, check=False).stdout.decode().strip()
        if out.startswith("160000 commit "):
            sha, sub = out.split()[2], CHROMIUM / prefix
            if git(sub, "cat-file", "-e", f"{sha}^{{commit}}", check=False).returncode != 0:
                git(sub, "fetch", "-q", "--depth", "1", "origin", sha)
            return blob(sub, sha, "/".join(parts[i:]))
    return None


def apply_patch(pristine, patch, rel):
    """Apply a patch (bytes) for file rel onto pristine (bytes|None); return bytes|None."""
    if patch is None:
        return pristine
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / rel
        if pristine is not None:
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(pristine)
        r = subprocess.run(["git", "apply", "-p1", "--whitespace=nowarn", "-"],
                           cwd=d, input=patch, capture_output=True)
        if r.returncode != 0:
            raise RuntimeError(f"patch does not apply to its own base: {rel}\n"
                               f"{r.stderr.decode(errors='replace')}")
        return f.read_bytes() if f.exists() else None


def make_patch(pristine, result, rel):
    """Patch text turning pristine (bytes|None) into result (bytes), upstream format."""
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(["git", "init", "-q"], cwd=d, check=True)
        f = Path(d) / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        if pristine is not None:
            f.write_bytes(pristine)
            subprocess.run(["git", "add", rel], cwd=d, check=True)
            subprocess.run(["git", "-c", "user.name=x", "-c", "user.email=x@x",
                            "commit", "-qm", "base"], cwd=d, check=True)
        f.write_bytes(result)
        if pristine is None:
            subprocess.run(["git", "add", "-N", rel], cwd=d, check=True)
        r = subprocess.run(["git", "-c", "core.fileMode=false", "diff", "--full-index",
                            "--", rel], cwd=d, capture_output=True, check=True)
        return r.stdout


def merge3(ours, base, theirs):
    """git merge-file; returns (bytes, n_conflicts)."""
    with tempfile.TemporaryDirectory() as d:
        paths = []
        for name, data in (("ours", ours), ("base", base), ("theirs", theirs)):
            p = Path(d) / name
            p.write_bytes(data or b"")
            paths.append(str(p))
        r = subprocess.run(["git", "merge-file", "-p", "-L", "sumo", "-L", "base(old upstream)",
                            "-L", "upstream(new)", *paths], capture_output=True)
        if r.returncode < 0:
            raise RuntimeError(r.stderr.decode())
        return r.stdout, r.returncode


def sumo_changed_patches(sumo_ref, base_ref):
    out = git(BROWSER, "diff", "--numstat", base_ref, sumo_ref, "--", PATCH_DIR).stdout.decode()
    files = []
    for line in out.splitlines():
        a, b, path = line.split("\t", 2)
        if a == "-" or int(a) + int(b) > 0:
            files.append(path[len(PATCH_DIR) + 1:])
    return files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sumo-ref", default="sumo-148-final")
    ap.add_argument("--upstream-ref", default="origin/main")
    ap.add_argument("--base-ref", help="default: merge-base(sumo-ref, upstream-ref)")
    ap.add_argument("--old-tag")
    ap.add_argument("--new-tag", required=True)
    ap.add_argument("--worktree", default=str(BROWSER), help="where new patches are written")
    ap.add_argument("--out", default=str(LOGS / "remerge"))
    ap.add_argument("--only", nargs="*", help="limit to these chromium paths")
    ap.add_argument("--exclude", nargs="*", default=[], help="skip these chromium paths")
    ap.add_argument("--finish", nargs="*", help="make patches from resolved conflict files")
    a = ap.parse_args()

    out = Path(a.out)
    target = Path(a.worktree) / PATCH_DIR

    if a.finish:
        for rel in a.finish:
            resolved = (out / "conflicts" / rel).read_bytes()
            if b"<<<<<<< sumo" in resolved or b">>>>>>> upstream(new)" in resolved:
                sys.exit(f"still has conflict markers: {rel}")
            pristine_new = chromium_blob(a.new_tag, rel)
            if resolved == (pristine_new or b""):
                if (target / rel).exists():
                    (target / rel).unlink()
                print(f"finished {rel} (no patch needed: equals pristine)")
                continue
            (target / rel).parent.mkdir(parents=True, exist_ok=True)
            (target / rel).write_bytes(make_patch(pristine_new, resolved, rel))
            print(f"finished {rel}")
        return

    base_ref = a.base_ref or git(BROWSER, "merge-base", a.sumo_ref, a.upstream_ref).stdout.decode().strip()
    files = [f for f in (a.only or sumo_changed_patches(a.sumo_ref, base_ref)) if f not in a.exclude]
    clean, conflicted, unchanged = [], [], []
    for rel in files:
        p_base = blob(BROWSER, base_ref, f"{PATCH_DIR}/{rel}")
        p_ours = blob(BROWSER, a.sumo_ref, f"{PATCH_DIR}/{rel}")
        p_theirs = blob(BROWSER, a.upstream_ref, f"{PATCH_DIR}/{rel}")
        old = chromium_blob(a.old_tag, rel)
        new = chromium_blob(a.new_tag, rel)
        if p_ours is None:
            # Sumo deleted an upstream patch: keep it deleted unless upstream changed it.
            print(f"SUMO-DELETED  {rel} (upstream new patch {'present' if p_theirs else 'absent'})")
            if p_theirs is not None:
                conflicted.append(rel)
            continue
        base = apply_patch(old, p_base, rel)
        ours = apply_patch(old, p_ours, rel)
        theirs = apply_patch(new, p_theirs, rel)
        merged, n = merge3(ours, base, theirs)
        if n == 0:
            if merged == (new or b""):
                unchanged.append(rel)
                if (target / rel).exists():
                    (target / rel).unlink()
                continue
            (target / rel).parent.mkdir(parents=True, exist_ok=True)
            (target / rel).write_bytes(make_patch(new, merged, rel))
            clean.append(rel)
        else:
            c = out / "conflicts" / rel
            c.parent.mkdir(parents=True, exist_ok=True)
            c.write_bytes(merged)
            conflicted.append(rel)
    print(f"clean: {len(clean)}  conflicts: {len(conflicted)}  no-op: {len(unchanged)}")
    for rel in conflicted:
        print(f"  CONFLICT {rel}  -> {out / 'conflicts' / rel}")
    (out / "conflicts.txt").parent.mkdir(parents=True, exist_ok=True)
    (out / "conflicts.txt").write_text("\n".join(conflicted) + "\n")


if __name__ == "__main__":
    main()
