#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# sync-chromium-mac.sh — the Mac build's Chromium checkout and tools, on the Mac: the first checkout, and each move
# to a new Chromium version. The version is packages/browser/CHROMIUM_VERSION.
#
# Everything lands in $SUMO_BUILD (sumo-paths.sh; default ~/sumo-build); nothing is installed on the system except
# Xcode's own Metal compiler, which Chromium's shaders need. Xcode itself must be there.
#
# Usage:   bash sync-chromium-mac.sh       Resumes: just re-run it.

set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"

VER="$(awk -F= '{v = v (NR > 1 ? "." : "") $2} END {print v}' "${SUMO_REPO}/packages/browser/CHROMIUM_VERSION")"
JOBS="${SUMO_SYNC_JOBS:-4}"
export PATH="${DEPOT_TOOLS}:${PATH}" DEPOT_TOOLS_UPDATE=0 DEPOT_TOOLS_METRICS=0

say() { echo "[$(date '+%H:%M:%S')] $*"; }
trap 'say "✗ FAILED at line ${LINENO}"' ERR

say "tools"
mkdir -p "${CHROMIUM_ROOT}" "${SUMO_TOOLS}"
[[ -d "${DEPOT_TOOLS}" ]] || git clone -q --depth=1 https://chromium.googlesource.com/chromium/tools/depot_tools.git "${DEPOT_TOOLS}"
[[ -f "${DEPOT_TOOLS}/python3_bin_reldir.txt" ]] || "${DEPOT_TOOLS}/ensure_bootstrap"
if [[ ! -x "${SUMO_UV}" ]]; then   # Python and prep's packages, from packages/browser/uv.lock
  tmp="$(mktemp -d)"
  curl -fsSL -o "${tmp}/uv.tar.gz" "https://github.com/astral-sh/uv/releases/download/${SUMO_UV_VERSION}/uv-aarch64-apple-darwin.tar.gz"
  echo "${SUMO_UV_MAC_SHA256}  ${tmp}/uv.tar.gz" | shasum -a 256 -c - >/dev/null
  tar -xzf "${tmp}/uv.tar.gz" -C "${tmp}" && mv "${tmp}/uv-aarch64-apple-darwin/uv" "${SUMO_UV}"
  rm -r "${tmp}"
fi
xcrun metal --version >/dev/null 2>&1 || xcodebuild -downloadComponent MetalToolchain

say "Chromium ${VER} (gclient sync -j ${JOBS})"
cat > "${CHROMIUM_ROOT}/.gclient" <<'GCLIENT'
solutions = [
  {
    "name": "src",
    "url": "https://chromium.googlesource.com/chromium/src.git",
    "managed": False,
    "custom_deps": {},
    "custom_vars": {},
  },
]
target_cpus = ['x64', 'arm64']
target_os = ['mac']
GCLIENT
[[ -d "${CHROMIUM_SRC}/.git" ]] || git init -q "${CHROMIUM_SRC}"
cd "${CHROMIUM_SRC}"
git remote get-url origin >/dev/null 2>&1 || git remote add origin https://chromium.googlesource.com/chromium/src.git
# Without this, gclient lists every ref of the remote (hundreds of MB) to learn the default branch.
git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/main
git rev-parse --verify --quiet "refs/tags/${VER}^{commit}" >/dev/null \
  || git fetch --progress --depth=1 --no-tags origin "+refs/tags/${VER}:refs/tags/${VER}"
if [[ "$(git rev-parse --verify --quiet HEAD)" != "$(git rev-parse "refs/tags/${VER}^{commit}")" ]]; then
  git checkout -q --force --detach "refs/tags/${VER}"
fi
gclient sync -D --no-history --shallow --reset --force -j "${JOBS}"

[[ "$(sumo_chromium_version)" == "${VER}" ]] || { say "✗ the tree is $(sumo_chromium_version), not ${VER}"; exit 1; }
say "✓ Chromium ${VER} at ${CHROMIUM_SRC}"
