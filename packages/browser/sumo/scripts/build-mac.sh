#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# build-mac.sh — Sumo Browser for macOS, built on a Mac (it needs Xcode).
#
# The tree comes from sync-chromium-mac.sh and must be prepped for the same CPU first
# (prep.py --os macos --arch <cpu>). Each CPU has its own out dir (out/Mac<major>-<cpu>).
#
# Usage:   SUMO_TARGET_ARCH=<x64|arm64> bash build-mac.sh     (release)
#          SUMO_OFFICIAL=1 SUMO_RELEASE=<n> ...               (Amplified Architect's release n)
#          SUMO_TARGETS="<ninja targets>" ...                 (build only these)
# Resumes: just re-run it: ninja picks up where it left off.
# Load:    SUMO_JOBS parallel jobs (default 2).

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"

CPU="${SUMO_TARGET_ARCH:?x64 or arm64}"
MAJOR="$(sumo_chromium_version | cut -d. -f1)"
OUT_DIR="out/Mac${MAJOR}-${CPU}"
SUMO_JOBS="${SUMO_JOBS:-2}"
SUMO_TARGETS="${SUMO_TARGETS:-chrome chromedriver}"
APP="${OUT_DIR}/Sumo.app"
mkdir -p "${SUMO_LOGS}"
LOG="${SUMO_LOGS}/mac-build-$(date '+%Y%m%d-%H%M%S').log"

say() { echo "[$(date '+%H:%M:%S')] $*" | tee -a "${LOG}"; }
die() { say "✗ $1"; exit 1; }

say "Sumo Mac build (${CPU}) starting. Log: ${LOG}"
cd "${CHROMIUM_SRC}" || die "chromium src missing: ${CHROMIUM_SRC}"
export PATH="${DEPOT_TOOLS}:${PATH}" DEPOT_TOOLS_UPDATE=0 DEPOT_TOOLS_METRICS=0
# The tree serves one CPU at a time: its tor says which.
TREE_CPU="$(lipo -archs chrome/browser/sumo_tor/bin/tor 2>/dev/null | sed 's/x86_64/x64/')"
[[ "${TREE_CPU}" == "${CPU}" ]] || die "the tree is prepped for '${TREE_CPU:-no Mac}', not ${CPU} (prep.py --os macos --arch ${CPU})"

GN_ARGS_NEW="$(sumo_gn_args "${SUMO_REPO}/packages/browser/sumo/gn/mac-release.gn" 2>>"${LOG}")" \
  || die "official build: $(tail -1 "${LOG}")"
GN_ARGS_NEW="${GN_ARGS_NEW}
target_cpu = \"${CPU}\""
# The version carries the release, as on Windows: MAJOR.<release>.BUILD.PATCH in an official build, MINOR 0 otherwise.
sumo_set_release_minor "$([[ "${SUMO_OFFICIAL:-0}" == 1 ]] && echo "${SUMO_RELEASE}" || echo 0)"
CHECK="$(sumo_compile_settings_check "${OUT_DIR}" "${GN_ARGS_NEW}")" || die "${CHECK}"
mkdir -p "${OUT_DIR}"
if [[ "$(cat "${OUT_DIR}/args.gn" 2>/dev/null)" != "${GN_ARGS_NEW}" ]]; then printf '%s\n' "${GN_ARGS_NEW}" > "${OUT_DIR}/args.gn"; fi
gn gen "${OUT_DIR}" >>"${LOG}" 2>&1 || die "gn gen FAILED — see ${LOG}"
say "✓ gn gen ${OUT_DIR}"
[[ "${SUMO_GN_ONLY:-0}" == 1 ]] && exit 0

if [[ " ${SUMO_TARGETS} " == *" chrome "* ]]; then
  # Ninja leaves files in a bundle that it no longer packs (an older version's folder): the bundles are made anew.
  # The stamp is the step that links the framework's current version.
  rm -rf "${OUT_DIR}"/Sumo*.app "${OUT_DIR}"/Sumo*.framework "${OUT_DIR}/obj/chrome/run_chrome_framework_package.stamp"
fi
say "autoninja -j ${SUMO_JOBS} ${SUMO_TARGETS}"
START=$(date +%s)
# SUMO_KEEP_GOING=1 (the Sumo-sources stage): every failing step is reported in one run, not only the first.
KEEP=1; [[ "${SUMO_KEEP_GOING:-0}" == 1 ]] && KEEP=0
# shellcheck disable=SC2086
if ! autoninja -j "${SUMO_JOBS}" -k "${KEEP}" -C "${OUT_DIR}" ${SUMO_TARGETS} >>"${LOG}" 2>&1; then
  tail -25 "${LOG}"
  die "autoninja FAILED after $(( ($(date +%s) - START) / 60 )) min"
fi
if [[ " ${SUMO_TARGETS} " == *" chrome "* ]]; then
  # The agent server in the app must be the prepped one.
  cmp -s chrome/browser/sumo/server/resources/bin/sumo_server \
    "${APP}/Contents/Resources/SumoServer/default/resources/bin/sumo_server" || die "${APP} holds another agent server than the tree"
  sumo_compile_settings_save "${OUT_DIR}" "${GN_ARGS_NEW}"
fi
say "✓✓ BUILD COMPLETE in $(( ($(date +%s) - START) / 60 )) min: ${CHROMIUM_SRC}/${OUT_DIR}"
