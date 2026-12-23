#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# build-windows.sh — Sumo Browser Windows x64 cross-compile from WSL.
#
# Produces a production-like RELEASE build (single sumo.exe + chrome.dll +
# resources), NOT official/LTO — so incremental rebuilds while integrating
# components (adblock/tor/etc.) stay fast. To cut a real shippable release
# later, flip is_official_build=true in the GN args and rebuild.
#
# Layout and toolchain: sumo-paths.sh (same folder). The tree lives on a Linux (ext4)
# disk ($SUMO_BUILD); the compiler is Chromium's clang-cl/lld-link with
# Chromium's hermetic Windows toolchain (our packaged VS 2026 + SDK, unpacked under
# ciopfs by build/vs_toolchain.py, docs/win_cross.md) and sccache. Nothing here uses
# WSL interop or /mnt/c: the build is pure Linux.
#
# Usage:   bash build-windows.sh                                   (release, out/$SUMO_OUT_NAME)
#          SUMO_GN=win-dev OUT_DIR=out/Win159dev bash ...       (component dev build)
#          SUMO_TARGETS="<ninja targets>" bash ...                (build only these)
# Resumes: just re-run it — ninja picks up where it left off.
# Load:    SUMO_JOBS parallel jobs (default 8), niced.
# After a chrome build: a runnable copy goes to $SUMO_RUN_DIR/<out dir> on a Windows drive
# (Windows runs test builds from there; SUMO_RUN_COPY=0 skips it).

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"

OUT_DIR="${OUT_DIR:-out/${SUMO_OUT_NAME:?set SUMO_OUT_NAME (no Chromium tree to name it from)}}"
OUT_NAME="$(basename "${OUT_DIR}")"
SUMO_GN="${SUMO_GN:-win-release}"   # packages/browser/sumo/gn/<name>.gn
SUMO_JOBS="${SUMO_JOBS:-8}"
SUMO_TARGETS="${SUMO_TARGETS:-chrome chromedriver sumo_notices_unittests sumo_ports_unittests sumo_login_unittests sumo_downloads_unittests}"
GN_ARGS_SRC="${SUMO_REPO}/packages/browser/sumo/gn/${SUMO_GN}.gn"
mkdir -p "${SUMO_LOGS}"
TS="$(date '+%Y%m%d-%H%M%S')"
LOG="${SUMO_LOGS}/win-build-${TS}.log"
MARKER="${SUMO_LOGS}/win-build-${TS}.status"

say() { echo "[$(date '+%H:%M:%S')] $*" | tee -a "${LOG}"; }
die() { say "✗ $1"; echo "FAILED: ${2:-$1}" > "${MARKER}"; exit 1; }

: > "${LOG}"
say "Sumo Windows build starting. Log: ${LOG}"

# --- Preflight 1: build disk + tree ---------------------------------------------
sumo_build_disk >>"${LOG}" 2>&1 || die "build disk not mounted (see ${LOG})" "build disk"
cd "${CHROMIUM_SRC}" || die "chromium src missing: ${CHROMIUM_SRC}" "no src"
say "✓ tree ${CHROMIUM_SRC} ($(sumo_chromium_version))"

# Pure-Linux environment: depot_tools first, no Windows dirs on PATH, temp files on the
# build disk (not the WSL root disk on C:).
export PATH="${DEPOT_TOOLS}:$(tr ':' '\n' <<<"${PATH}" | grep -v '^/mnt/' | paste -sd:)"
export TMPDIR="${SUMO_BUILD}/tmp"; mkdir -p "${TMPDIR}"

# --- Preflight 2: hermetic Windows toolchain (ciopfs mount + unpack/verify) ----------
sumo_toolchain_ready >>"${LOG}" 2>&1 || die "Windows toolchain not ready (see ${LOG})" "toolchain"
say "✓ Windows toolchain $(cat "${SUMO_TOOLCHAIN_DIR}/CURRENT") (vs_files under ciopfs)"

# --- Preflight 3: sccache --------------------------------------------------------
sumo_sccache_env >>"${LOG}" 2>&1 || die "sccache not available (see ${LOG})" "sccache"
sumo_sccache_running || sccache --start-server >>"${LOG}" 2>&1
sumo_sccache_running || die "sccache server did not start (see ${LOG}, ${SCCACHE_ERROR_LOG})" "sccache"
sccache --zero-stats >/dev/null 2>&1
say "✓ $(sccache --version) cache ${SCCACHE_DIR} (max ${SCCACHE_CACHE_SIZE})"

# --- Preflight 4: cross resource compiler (rc) must exist --------------------
# The DEPS download_from_google_storage hooks for rc don't always fire on
# `gclient sync`; without linux64/rc the compile dies ~20% in. Self-heal here
# (the binary is a tracked .sha1, so this is the canonical fetch, not a hack).
RC="build/toolchain/win/rc/linux64/rc"
if [[ ! -x "${RC}" ]]; then
  say "cross rc missing — fetching from chromium-browser-clang/rc..."
  python3 "${DEPOT_TOOLS}/download_from_google_storage.py" \
    --no_resume --num_threads=4 --bucket chromium-browser-clang/rc \
    -s "${RC}.sha1" >>"${LOG}" 2>&1
  chmod +x "${RC}" 2>/dev/null
fi
[[ -x "${RC}" ]] || die "could not obtain ${RC} — compile would fail ~20% in" "missing rc"
say "✓ cross rc present"

# --- Preflight 5: gn gen (fails fast if config/toolchain broken) ----
[[ -f "${GN_ARGS_SRC}" ]] || die "GN args missing: ${GN_ARGS_SRC}" "no gn args"
mkdir -p "${OUT_DIR}"
# The official build (SUMO_OFFICIAL=1, Amplified Architect's releases only) is the release
# args with every updater on: enable_sumo_updater and sumo_official_gn_args (sumo-paths.sh).
GN_ARGS_NEW="$(cat "${GN_ARGS_SRC}")"
if [[ "${SUMO_OFFICIAL:-0}" == 1 ]]; then
  OFFICIAL_ARGS="$(sumo_official_gn_args 2>>"${LOG}")" || die "official build: $(tail -1 "${LOG}")" "official args"
  grep -q '^enable_sumo_updater = false$' <<<"${GN_ARGS_NEW}" || die "${SUMO_GN}.gn: no 'enable_sumo_updater = false' line to turn on" "official args"
  # The Store updates a Store build (SUMO_STORE=1): Sumo's own updater stays off there.
  [[ "${SUMO_STORE:-0}" == 1 ]] || GN_ARGS_NEW="$(sed 's/^enable_sumo_updater = false$/enable_sumo_updater = true/' <<<"${GN_ARGS_NEW}")"
  # A release's installer is packed as small as Chromium can (about 8 minutes more): 237 MB, not 334.
  GN_ARGS_NEW="${GN_ARGS_NEW}
${OFFICIAL_ARGS}
fast_archive_compression = false"
fi
# The Microsoft Store build (SUMO_STORE=1, release-plan section 9) ships as an MSIX
# (make-msix.py), never through mini_installer.
if [[ "${SUMO_STORE:-0}" == 1 ]]; then
  [[ " ${SUMO_TARGETS} " != *" mini_installer "* ]] || die "SUMO_STORE=1 ships an MSIX (make-msix.py), not mini_installer" "store targets"
  GN_ARGS_NEW="${GN_ARGS_NEW}
# Microsoft Store build (SUMO_STORE=1)
sumo_store_build = true"
fi
# A contributor's agent CRX (build_sumo_agent.sh without Sumo's key) carries its developer key's ID.
AGENT_ID_FILE="${SUMO_REPO}/packages/browser/resources/binaries/sumo_agent/extension_id"
if [[ -s "${AGENT_ID_FILE}" ]]; then
  GN_ARGS_NEW="${GN_ARGS_NEW}
# Contributor build: the agent CRX is signed with a developer key
sumo_agent_extension_id = \"$(cat "${AGENT_ID_FILE}")\""
fi
# The installer's version carries the release: MAJOR.<release>.BUILD.PATCH in an official build, MINOR 0 otherwise.
sumo_set_release_minor "$([[ "${SUMO_OFFICIAL:-0}" == 1 ]] && echo "${SUMO_RELEASE}" || echo 0)"
CHECK="$(sumo_compile_settings_check "${OUT_DIR}" "${GN_ARGS_NEW}")" || die "${CHECK}" "compile-wide args changed"
if [[ "$(cat "${OUT_DIR}/args.gn" 2>/dev/null)" != "${GN_ARGS_NEW}" ]]; then printf '%s\n' "${GN_ARGS_NEW}" > "${OUT_DIR}/args.gn"; fi
say "Running gn gen ${OUT_DIR} with ${SUMO_GN}.gn..."
gn gen "${OUT_DIR}" >>"${LOG}" 2>&1 || die "gn gen FAILED — see ${LOG}. Not starting the long compile." "gn gen"
say "✓ gn gen OK — config valid"
if [[ "${SUMO_GN_ONLY:-0}" == 1 ]]; then printf 'SUCCESS\ngn_only=1\n' > "${MARKER}"; exit 0; fi

# --- Outputs the build no longer makes --------------------------------------------
# chrome.exe before sumo.exe, the server folder under its old name: the rsync below
# would stage them next to the new build. ninja -t cleandead removes them, but cannot
# remove a dead output that is a folder holding files (a copied directory): such a
# folder (a relative path inside the out dir) is removed whole, then it runs again.
clean_dead_outputs() {
  local out dir i
  for i in $(seq 1 50); do
    if out=$(nice -n 10 ninja -C "${OUT_DIR}" -t cleandead 2>&1); then
      echo "${out}" >>"${LOG}"; return 0
    fi
    echo "${out}" >>"${LOG}"
    dir=$(sed -n 's/.*ninja: error: remove(\(.*\)): Directory not empty.*/\1/p' <<<"${out}" | head -1)
    [[ -n "${dir}" && "${dir}" != /* && "${dir}" != *..* && -d "${OUT_DIR}/${dir}" ]] || return 1
    rm -rf -- "${OUT_DIR:?}/${dir}"
    (cd "${OUT_DIR}" && rmdir -p --ignore-fail-on-non-empty "$(dirname "${dir}")" 2>/dev/null) || true
  done
  return 1
}
clean_dead_outputs || die "ninja -t cleandead FAILED — see ${LOG}" "cleandead"
say "✓ outputs the build no longer makes removed"

# --- Build (the long part) ----------------------------------------------------
say "Starting autoninja -j ${SUMO_JOBS} ${SUMO_TARGETS} (niced)."
say "  (tail -f ${LOG} to watch)"
BUILD_START=$(date +%s)
# No fixed time limit: a slow build is fine. Only a STALL stops it: if the log has
# not grown for SUMO_STALL_MIN minutes (default 45), ninja's own process group is
# stopped. Completed work is kept; re-running resumes.
STALL_MIN="${SUMO_STALL_MIN:-45}"
# shellcheck disable=SC2086
# SUMO_KEEP_GOING=1 (the Sumo-sources stage): every failing step is reported in one run, not only the first.
KEEP_GOING=(); [[ "${SUMO_KEEP_GOING:-0}" == 1 ]] && KEEP_GOING=(-k 0)
setsid nice -n 10 autoninja -j "${SUMO_JOBS}" "${KEEP_GOING[@]}" -C "${OUT_DIR}" ${SUMO_TARGETS} >>"${LOG}" 2>&1 &
NINJA_PID=$!
echo "${NINJA_PID}" > "${SUMO_LOGS}/ninja.pgid"   # its process group, for a job runner that stops the build
last_size=-1; still=0
while kill -0 "${NINJA_PID}" 2>/dev/null; do
  sleep 60
  size=$(stat -c %s "${LOG}" 2>/dev/null || echo 0)
  if [[ "${size}" == "${last_size}" ]]; then still=$((still + 1)); else still=0; last_size=${size}; fi
  if (( still >= STALL_MIN )); then
    say "✗ no build progress for ${STALL_MIN} min: stopping ninja (pgid ${NINJA_PID})"
    kill -TERM -- "-${NINJA_PID}" 2>/dev/null
    echo "FAILED: stalled ${STALL_MIN} min" > "${MARKER}"
  fi
done
wait "${NINJA_PID}"; NINJA_RC=$?
CACHE=""
if sumo_sccache_running; then
  CACHE="$(sccache --show-stats 2>/dev/null | grep -E '^(Compile requests|Cache hits|Cache misses|Cache hits rate)  ' | sed 's/  */ /g' | paste -sd';')"
  sccache --stop-server >/dev/null 2>&1 || true
fi
say "sccache: ${CACHE:-server not running}"
if (( NINJA_RC == 0 )); then
  BUILD_END=$(date +%s)
  MINS=$(( (BUILD_END - BUILD_START) / 60 ))
  CHROME="${CHROMIUM_SRC}/${OUT_DIR}/sumo.exe"
  if [[ " ${SUMO_TARGETS} " != *" chrome "* ]]; then
    say "✓ targets built in ${MINS} min: ${SUMO_TARGETS}"
    printf 'SUCCESS\nduration_min=%s\ntargets=%s\nsccache=%s\n' "${MINS}" "${SUMO_TARGETS}" "${CACHE}" > "${MARKER}"
    exit 0
  elif [[ -f "${CHROME}" ]]; then
    SIZE=$(du -h "${CHROME}" | cut -f1)
    say "✓✓ BUILD COMPLETE in ${MINS} min. sumo.exe = ${SIZE}"
    sumo_compile_settings_save "${OUT_DIR}" "${GN_ARGS_NEW}"
    say "    ${CHROME}"
    printf 'SUCCESS\nduration_min=%s\nchrome_exe=%s\nsize=%s\nsccache=%s\n' "${MINS}" "${CHROME}" "${SIZE}" "${CACHE}" > "${MARKER}"
  else
    die "ninja reported success but sumo.exe is missing — check ${LOG}" "no sumo.exe despite ninja success"
  fi
else
  say "✗ autoninja FAILED — last lines of log:"
  tail -25 "${LOG}"
  echo "FAILED: compile error" > "${MARKER}"
  exit 1
fi

# --- Post-build: stage the sidecar where the RUNTIME looks for it ------------
# sumo_server_manager.cc::GetSumoServerResourcesPath (IS_WIN) resolves
# the sidecar under  out/<dir>/<chromium_version>/SumoServer/...  (correct
# for an INSTALLED layout where chrome.dll lives in a versioned subdir). But gn's
# sumo_server_resources_copy target stages to the NON-versioned
# out/<dir>/SumoServer/...  Running sumo.exe straight from the build output
# has no versioned subdir, so the sidecar fails to launch -> the HTTP API (9200)
# never binds -> the Assistant shows "Failed to fetch". Mirror the resources into
# the versioned dir. Version is derived from chrome/VERSION
# (== version_info::GetVersionNumber()).
#
# gn's own stage_resources.py keeps out/<dir>/SumoServer current, and the installer packs it.
VERSION="$(sumo_binary_version)"  # MINOR = the release in an official build: sumo.exe looks there
PREPPED="chrome/browser/sumo/server/resources"
ENGINE="${PREPPED}/bin/sumo_server.exe"
[[ -n "${VERSION}" ]] || die "chrome/VERSION is missing" "sidecar staging"
[[ -f "${ENGINE}" ]] || die "${ENGINE} is missing: run prep (build_sumo_agent.sh --server builds it)" "sidecar staging"
cmp -s "${ENGINE}" "${OUT_DIR}/SumoServer/default/resources/bin/sumo_server.exe" \
  || die "${OUT_DIR}/SumoServer holds another engine than ${ENGINE}" "stale engine"
VERSIONED="${OUT_DIR}/${VERSION}/SumoServer/default/resources"
mkdir -p "${VERSIONED}" && rsync -a --delete "${PREPPED}/" "${VERSIONED}/" >>"${LOG}" 2>&1 \
  || die "could not stage the agent server into ${VERSIONED}" "sidecar staging"
say "✓ staged sidecar ($(sha1sum "${ENGINE}" | cut -c1-12)) at ${VERSIONED}"

# The installer must carry that same engine, not an older one.
if [[ " ${SUMO_TARGETS} " == *" mini_installer "* ]]; then
  WANT="$(python3 -c 'import sys, zlib; print("%08X" % zlib.crc32(open(sys.argv[1], "rb").read()))' "${ENGINE}")"
  PACKED="$(7z l -slt "${OUT_DIR}/chrome.7z" | awk '/^Path = /{hit = /sumo_server\.exe$/} hit && /^CRC = /{print $3}')"
  [[ -n "${WANT}" && "${PACKED}" == "${WANT}" ]] \
    || die "the installer carries another engine than ${ENGINE} (CRC ${PACKED:-none}, wanted ${WANT})" "stale engine in installer"
  say "✓ the installer carries the staged engine (CRC ${WANT})"
  if [[ "${SUMO_OFFICIAL:-0}" == 1 ]]; then
    7z l -slt "${OUT_DIR}/chrome.packed.7z" | grep '^Method = .*BCJ2' >/dev/null \
      || die "the release's installer is packed with the fast setting (about 100 MB larger)" "installer packing"
    say "✓ the installer is packed small ($(du -m "${OUT_DIR}/mini_installer.exe" | cut -f1) MB)"
  fi
fi

# --- Post-build: runnable copy on a Windows drive (Windows can't run builds well from ext4) -------
if [[ "${SUMO_RUN_COPY:-1}" == 1 ]]; then
  RUN="${SUMO_RUN_DIR}/${OUT_NAME}"
  mkdir -p "${RUN}"
  sumo_move_running_aside "${RUN}" >>"${LOG}" 2>&1 || true   # a test's SumoLink or Tor still running there
  if rsync -a --delete "${SUMO_RUNTIME_EXCLUDES[@]}" "${CHROMIUM_SRC}/${OUT_DIR}/" "${RUN}/" >>"${LOG}" 2>&1; then
    say "✓ runnable copy: ${SUMO_RUN_DIR_WIN}\\${OUT_NAME} ($(du -sh "${RUN}" | cut -f1))"
    echo "run_dir=${RUN}" >> "${MARKER}"
  else
    say "✗ runnable copy to ${RUN} failed (see ${LOG})"
    echo "FAILED: run copy" > "${MARKER}"; exit 1
  fi
fi

say "Done. Status: ${MARKER}"
