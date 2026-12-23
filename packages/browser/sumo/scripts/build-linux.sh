#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# build-linux.sh — Sumo Browser for Linux x86_64, built natively in WSL.
#
# The same Chromium tree as the Windows build, its own out dir (out/Linux<major>), Chromium's clang
# and the Debian sysroot from the tree, sccache. The tree must be prepped for Linux first
# (prep.py --os linux; the build pipeline does it). Linux runs the build where it is: no runnable
# copy on a Windows drive.
#
# Usage:   bash build-linux.sh                        (release, out/Linux<major>)
#          SUMO_OFFICIAL=1 SUMO_RELEASE=<n> bash ...  (Amplified Architect's release n)
#          SUMO_TARGETS="<ninja targets>" bash ...    (build only these)
# Resumes: just re-run it: ninja picks up where it left off.
# Load:    SUMO_JOBS parallel jobs (default 8), niced.

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"

MAJOR="$(sumo_chromium_version | cut -d. -f1)"
OUT_DIR="${SUMO_LINUX_OUT_DIR:-out/Linux${MAJOR}}"
SUMO_GN="${SUMO_GN:-linux-release}"   # packages/browser/sumo/gn/<name>.gn
SUMO_JOBS="${SUMO_JOBS:-8}"
SUMO_TARGETS="${SUMO_TARGETS:-chrome chromedriver chrome_sandbox}"  # chrome_sandbox: the packages ship it (setuid fallback)
GN_ARGS_SRC="${SUMO_REPO}/packages/browser/sumo/gn/${SUMO_GN}.gn"
mkdir -p "${SUMO_LOGS}"
TS="$(date '+%Y%m%d-%H%M%S')"
LOG="${SUMO_LOGS}/linux-build-${TS}.log"
MARKER="${SUMO_LOGS}/linux-build-${TS}.status"

say() { echo "[$(date '+%H:%M:%S')] $*" | tee -a "${LOG}"; }
die() { say "✗ $1"; echo "FAILED: ${2:-$1}" > "${MARKER}"; exit 1; }

: > "${LOG}"
say "Sumo Linux build starting. Log: ${LOG}"

# --- Preflight: build disk, tree, sysroot, sccache --------------------------------
sumo_build_disk >>"${LOG}" 2>&1 || die "build disk not mounted (see ${LOG})" "build disk"
cd "${CHROMIUM_SRC}" || die "chromium src missing: ${CHROMIUM_SRC}" "no src"
say "✓ tree ${CHROMIUM_SRC} ($(sumo_chromium_version))"
export PATH="${DEPOT_TOOLS}:$(tr ':' '\n' <<<"${PATH}" | grep -v '^/mnt/' | paste -sd:)"
export TMPDIR="${SUMO_BUILD}/tmp"; mkdir -p "${TMPDIR}"
[[ -d build/linux/debian_bullseye_amd64-sysroot/usr ]] \
  || die "no Debian sysroot (build/linux/sysroot_scripts/install-sysroot.py --arch=amd64)" "sysroot"
say "✓ Debian sysroot"
# The tree serves one OS at a time: a Windows-prepped tree has tor.exe where Linux wants tor.
[[ -f chrome/browser/sumo_tor/bin/tor && -f chrome/browser/sumo_link/bin/sumo-link ]] \
  || die "the tree is not prepped for Linux (prep.py --os linux)" "not prepped for linux"
sumo_sccache_env >>"${LOG}" 2>&1 || die "sccache not available (see ${LOG})" "sccache"
sumo_sccache_running || sccache --start-server >>"${LOG}" 2>&1
sumo_sccache_running || die "sccache server did not start (see ${LOG})" "sccache"
sccache --zero-stats >/dev/null 2>&1
say "✓ $(sccache --version)"

# --- gn gen ------------------------------------------------------------------------
[[ -f "${GN_ARGS_SRC}" ]] || die "GN args missing: ${GN_ARGS_SRC}" "no gn args"
mkdir -p "${OUT_DIR}"
GN_ARGS_NEW="$(cat "${GN_ARGS_SRC}")"
# The official build (SUMO_OFFICIAL=1): what Sumo updates by itself (the assistant, its extension, the Shields lists)
# is on. The browser itself updates through apt or the AppImage's update file: enable_sumo_updater is Windows only.
if [[ "${SUMO_OFFICIAL:-0}" == 1 ]]; then
  OFFICIAL_ARGS="$(sumo_official_gn_args 2>>"${LOG}")" || die "official build: $(tail -1 "${LOG}")" "official args"
  GN_ARGS_NEW="${GN_ARGS_NEW}
${OFFICIAL_ARGS}"
fi
# The version carries the release, as on Windows: MAJOR.<release>.BUILD.PATCH in an official build, MINOR 0 otherwise.
# The assistant's updates ask for a browser version (minBrowserVersion), and apt orders the packages by it.
sumo_set_release_minor "$([[ "${SUMO_OFFICIAL:-0}" == 1 ]] && echo "${SUMO_RELEASE}" || echo 0)"
# A contributor's agent CRX (build_sumo_agent.sh without Sumo's key) carries its developer key's ID.
AGENT_ID_FILE="${SUMO_REPO}/packages/browser/resources/binaries/sumo_agent/extension_id"
if [[ -s "${AGENT_ID_FILE}" ]]; then
  GN_ARGS_NEW="${GN_ARGS_NEW}
# Contributor build: the agent CRX is signed with a developer key
sumo_agent_extension_id = \"$(cat "${AGENT_ID_FILE}")\""
fi
CHECK="$(sumo_compile_settings_check "${OUT_DIR}" "${GN_ARGS_NEW}")" || die "${CHECK}" "compile-wide args changed"
if [[ "$(cat "${OUT_DIR}/args.gn" 2>/dev/null)" != "${GN_ARGS_NEW}" ]]; then printf '%s\n' "${GN_ARGS_NEW}" > "${OUT_DIR}/args.gn"; fi
gn gen "${OUT_DIR}" >>"${LOG}" 2>&1 || die "gn gen FAILED — see ${LOG}. Not starting the long compile." "gn gen"
say "✓ gn gen ${OUT_DIR} (${SUMO_GN}.gn)"
if [[ "${SUMO_GN_ONLY:-0}" == 1 ]]; then printf 'SUCCESS\ngn_only=1\n' > "${MARKER}"; exit 0; fi

# --- Build -------------------------------------------------------------------------
say "Starting autoninja -j ${SUMO_JOBS} ${SUMO_TARGETS} (niced)."
BUILD_START=$(date +%s)
STALL_MIN="${SUMO_STALL_MIN:-45}"   # only a stall stops it (as build-windows.sh)
# shellcheck disable=SC2086
# SUMO_KEEP_GOING=1 (the Sumo-sources stage): every failing step is reported in one run, not only the first.
KEEP_GOING=(); [[ "${SUMO_KEEP_GOING:-0}" == 1 ]] && KEEP_GOING=(-k 0)
setsid nice -n 10 autoninja -j "${SUMO_JOBS}" "${KEEP_GOING[@]}" -C "${OUT_DIR}" ${SUMO_TARGETS} >>"${LOG}" 2>&1 &
NINJA_PID=$!
echo "${NINJA_PID}" > "${SUMO_LOGS}/ninja.pgid"
last_size=-1; still=0
while kill -0 "${NINJA_PID}" 2>/dev/null; do
  sleep 60
  size=$(stat -c %s "${LOG}" 2>/dev/null || echo 0)
  if [[ "${size}" == "${last_size}" ]]; then still=$((still + 1)); else still=0; last_size=${size}; fi
  if (( still >= STALL_MIN )); then
    say "✗ no build progress for ${STALL_MIN} min: stopping ninja (pgid ${NINJA_PID})"
    kill -TERM -- "-${NINJA_PID}" 2>/dev/null
  fi
done
wait "${NINJA_PID}"; NINJA_RC=$?
CACHE=""
if sumo_sccache_running; then
  CACHE="$(sccache --show-stats 2>/dev/null | grep -E '^(Compile requests|Cache hits|Cache misses)  ' | sed 's/  */ /g' | paste -sd';')"
  sccache --stop-server >/dev/null 2>&1 || true
fi
say "sccache: ${CACHE:-server not running}"
MINS=$(( ($(date +%s) - BUILD_START) / 60 ))
if (( NINJA_RC != 0 )); then
  say "✗ autoninja FAILED after ${MINS} min — last lines of log:"
  tail -25 "${LOG}"
  echo "FAILED: compile error" > "${MARKER}"
  exit 1
fi
if [[ " ${SUMO_TARGETS} " == *" chrome "* ]]; then
  [[ -x "${OUT_DIR}/chrome" ]] || die "ninja reported success but ${OUT_DIR}/chrome is missing" "no chrome binary"
  # Sumo ships the browser as `sumo` (the packages' launcher name, and the process name
  # users see); a hard link, so Chromium's own targets keep their `chrome`.
  ln -f "${OUT_DIR}/chrome" "${OUT_DIR}/sumo" || die "could not link ${OUT_DIR}/sumo" "sumo link"
fi

# The agent server beside the browser must be the prepped one (gn's stage_resources.py copies it).
ENGINE="chrome/browser/sumo/server/resources/bin/sumo_server"
if [[ " ${SUMO_TARGETS} " == *" chrome "* ]]; then
  cmp -s "${ENGINE}" "${OUT_DIR}/SumoServer/default/resources/bin/sumo_server" \
    || die "${OUT_DIR}/SumoServer holds another engine than ${ENGINE}" "stale engine"
fi
say "✓✓ BUILD COMPLETE in ${MINS} min: ${CHROMIUM_SRC}/${OUT_DIR}"
if [[ " ${SUMO_TARGETS} " == *" chrome "* ]]; then sumo_compile_settings_save "${OUT_DIR}" "${GN_ARGS_NEW}"; fi
printf 'SUCCESS\nduration_min=%s\nout_dir=%s\nsccache=%s\n' "${MINS}" "${OUT_DIR}" "${CACHE}" > "${MARKER}"
