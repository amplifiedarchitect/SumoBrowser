#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# sync-chromium.sh — move chromium-src/src to another Chromium tag (WSL host, Windows target).
#
# Mirrors upstream bos_build/steps/source/provision.py (fetch tag -> reset -> checkout
# -> gclient sync), plus a safety snapshot of the current working tree first, since
# that tree carries the applied Sumo patches.
#
# The tree is on a Linux (ext4) disk (sumo-paths.sh, same folder). gclient's win_toolchain hook
# unpacks our packaged Windows toolchain (DEPOT_TOOLS_WIN_TOOLCHAIN=1, see sumo_toolchain_env);
# if the new Chromium wants another VS/SDK, the sync stops after checkout and says so.
#
# Usage:  bash sync-chromium.sh 159.0.8154.59
# After:  sumo/prep.py --reset, then build-windows.sh
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"

VER="${1:?usage: sync-chromium.sh <chromium version tag>}"
ROOT="$CHROMIUM_ROOT"
SRC="$CHROMIUM_SRC"
JOBS="${SUMO_SYNC_JOBS:-6}"
mkdir -p "$SUMO_LOGS"
LOG="$SUMO_LOGS/sync-chromium-$VER-$(date +%Y%m%d-%H%M%S).log"
sumo_build_disk
export PATH="$DEPOT_TOOLS:$PATH" GCLIENT_SUPPRESS_GIT_VERSION_WARNING=1
# CIPD package cache: kept in the workspace ($SUMO).
export CIPD_CACHE_DIR="${CIPD_CACHE_DIR:-$SUMO/cache/cipd}"
mkdir -p "$CIPD_CACHE_DIR"

exec > >(tee -a "$LOG") 2>&1
say() { echo "[$(date '+%H:%M:%S')] $*"; }
trap 'say "FAILED at line $LINENO (exit $?)"' ERR

cd "$SRC"
OLD=$(sumo_chromium_version "$SRC")
say "sync $OLD -> $VER  (log $LOG)"

# 1. Safety snapshot of the working tree (applied patches + untracked added files).
SNAP="$SUMO/_attic/chromium-$OLD-worktree"
if [[ "$OLD" != "$VER" && ! -s "$SNAP/tracked.diff" ]]; then
  mkdir -p "$SNAP"
  say "snapshot: tracked diff"
  git diff HEAD --binary > "$SNAP/tracked.diff"
  say "snapshot: untracked files"
  git ls-files --others --exclude-standard -z > "$SNAP/untracked.list0"
  tar --null -T "$SNAP/untracked.list0" -czf "$SNAP/untracked.tgz"
  say "snapshot done: $(du -sh "$SNAP" | cut -f1)"
fi

# 2. Fetch only the pinned tag (full-history repo: never --depth).
if ! git rev-parse --verify --quiet "refs/tags/$VER^{commit}" >/dev/null; then
  say "fetching tag $VER"
  git fetch --no-tags origin "+refs/tags/$VER:refs/tags/$VER"
fi

# 3-4. Reset + checkout, skipped when resuming a sync that already checked out the tag.
if [[ "$(git rev-parse HEAD)" == "$(git rev-parse "refs/tags/$VER^{commit}")" && "${SUMO_FORCE_RESET:-0}" != 1 ]]; then
  say "already at $VER: skipping reset/checkout (SUMO_FORCE_RESET=1 to redo)"
else
# 3. Reset source, as upstream reset_source(): src, gclient-managed repos, submodules.
say "reset: src + managed repos"
git reset -q --hard HEAD
python3 - "$ROOT" <<'EOF' | while IFS= read -r repo; do git -C "$repo" reset -q --hard HEAD; git -C "$repo" clean -qfd; done
import ast, sys, pathlib
root = pathlib.Path(sys.argv[1]); src = (root / "src").resolve()
p = root / ".gclient_entries"
if p.exists():
    for node in ast.parse(p.read_text()).body:
        if isinstance(node, ast.Assign) and any(getattr(t, "id", "") == "entries" for t in node.targets):
            for name in ast.literal_eval(node.value):
                path = (root / name).resolve()
                if path != src and path.is_relative_to(src) and (path / ".git").exists():
                    print(path)
EOF
git submodule foreach --quiet --recursive 'git reset -q --hard HEAD && git clean -qfd'
git clean -qfd
git clean -qfdx --exclude=build_tools/ --exclude=uc_staging/ --exclude=buildtools/ \
  --exclude=tools/ --exclude=build/ -- chrome/ components/ third_party/

# 4. Checkout the tag.
say "checkout $VER"
git checkout -q --force --detach "refs/tags/$VER"
fi

# 5. Dependencies + hooks. The toolchain env comes from the checked-out vs_toolchain.py.
sumo_toolchain_env "$SRC"
say "gclient sync (-j $JOBS)"
# Windows Defender blocks one CIPD test package (chromium/third_party/updater/
# chrome_win_x86: old Chrome installers for the updater's own tests, flagged
# Trojan:Win32/Suschil!rfn by reputation). Nothing in the browser
# build uses it, so that one failure is tolerated: the remaining packages are
# installed and the hooks run separately. Any other failure stops the sync.
SYNC_OUT="$SUMO_LOGS/gclient-sync-$VER.out"
if ! gclient sync -D --no-history --shallow --reset --force -j "$JOBS" 2>&1 | tee "$SYNC_OUT"; then
  failed_pkgs=$(grep -oE 'failed to install [^ ]+' "$SYNC_OUT" | sort -u)
  if [[ "$failed_pkgs" == "failed to install chromium/third_party/updater/chrome_win_x86" ]]; then
    say "only the Defender-blocked updater test package failed; running hooks"
    gclient runhooks -j "$JOBS"
  else
    say "gclient sync failed:"; echo "${failed_pkgs:-see $SYNC_OUT}"; exit 1
  fi
fi

NEW=$(sumo_chromium_version "$SRC")
[[ "$NEW" == "$VER" ]] || { say "version mismatch after sync: $NEW"; exit 1; }
say "SYNC OK: chromium-src at $NEW"
