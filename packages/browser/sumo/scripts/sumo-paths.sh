# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# sumo-paths.sh: the one place Sumo's build layout and build environment live.
# Sourced by the build and test scripts in this folder. Defines paths and functions
# only; nothing runs on source.
#
# Sumo builds Windows x64 from Linux (WSL2): Chromium's clang-cl/lld-link with its
# hermetic Windows toolchain, a packaged copy of Visual Studio + the Windows SDK.
#
# Layout. Every path can be set in the environment or in a local env file,
# $SUMO_LOCAL_ENV (default: <workspace>/sumo-local.env), read first:
#   SUMO            workspace: the folder that holds this checkout (default), logs/,
#                   build/ (toolchain package, runnable copies), cache/, depot_tools/
#   SUMO_REPO       this checkout (found from this file's place)
#   SUMO_ANDROID_REPO  the Android app's own repo (default: sumo-android beside the workspace);
#                   its build reads this checkout's shared parts (agent, link, lists)
#   SUMO_BUILD      the Chromium tree and the compile cache. Put it on a Linux (ext4)
#                   disk: a tree on a Windows drive builds many times slower.
#     $SUMO_BUILD/chromium-src   gclient root; src/ = Chromium + Sumo's patches, out/<dir>
#     $SUMO_BUILD/sccache        compile cache
#     $SUMO_BUILD/brave-core     brave-core checkout (Shields vendor source for prep)
#   SUMO_RUN_DIR    runnable copies of out/<dir> on a Windows drive: Windows runs test
#                   builds from there (it runs them badly from ext4)
#   SUMO_OUT_NAME   the out dir name (default Win<Chromium major>, from the tree)
# Optional:
#   SUMO_BUILD_DISK_TASK   a Windows scheduled task that attaches a VHDX build disk;
#                          when set, $SUMO_BUILD must be a mountpoint holding a
#                          .sumo-build-disk marker, and the task is run if it is not
#   SUMO_PY_VENV           a venv with websocket-client: smoke-test.sh puts its bin first on PATH
#   SUMO_RELEASE_SCAN      a release scanner the smoke test runs on what ships
#                          (SUMO_RELEASE_SCAN_ALLOW: its allow list); skipped if unset

SUMO_REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
SUMO_SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUMO_LOCAL_ENV="${SUMO_LOCAL_ENV:-$(dirname "$SUMO_REPO")/sumo-local.env}"
# shellcheck source=/dev/null
[[ -f "$SUMO_LOCAL_ENV" ]] && source "$SUMO_LOCAL_ENV"

SUMO="${SUMO:-$(dirname "$SUMO_REPO")}"
SUMO_LOGS="${SUMO_LOGS:-$SUMO/logs}"
SUMO_BUILD="${SUMO_BUILD:-$HOME/sumo-build}"
[[ $(uname) == Darwin ]] && _tree=chromium-src.noindex || _tree=chromium-src    # Spotlight skips a .noindex folder
CHROMIUM_ROOT="${CHROMIUM_ROOT:-$SUMO_BUILD/$_tree}"
CHROMIUM_SRC="${CHROMIUM_SRC:-$CHROMIUM_ROOT/src}"
SUMO_PREP_STAMP=$CHROMIUM_ROOT/.sumo-prep.ok      # prep fingerprint of THIS tree (prep-stamp.sh)
export SUMO_BRAVE_CORE="${SUMO_BRAVE_CORE:-$SUMO_BUILD/brave-core}"   # Shields vendor source (stage-shields.sh)
export SUMO_GO="${SUMO_GO:-$SUMO_BUILD/tools/go1.27.5}"            # Go toolchain for Sumo Link (build_sumo_link.sh)
export SUMO_NODE="${SUMO_NODE:-$SUMO_BUILD/tools/node-v26.15.0-linux-x64}"  # Node 26 + pnpm 11 for Brave's build (the Android app)
export SUMO_ANDROID_REPO="${SUMO_ANDROID_REPO:-$(dirname "$SUMO")/sumo-android}"
DEPOT_TOOLS="${DEPOT_TOOLS:-$SUMO/depot_tools}"
SUMO_TOOLCHAIN_DIR="${SUMO_TOOLCHAIN_DIR:-$SUMO/build/toolchain}"
SUMO_RUN_DIR="${SUMO_RUN_DIR:-$SUMO/build/run}"
SUMO_TOOLS="${SUMO_TOOLS:-$SUMO_BUILD/tools}"
SUMO_UV_VERSION=0.11.3   # Python and its packages on the Mac (sync-chromium-mac.sh)
SUMO_UV_MAC_SHA256=b0e05e0b43a000fdc2132ee3f3400ba5dee427bc2337d3ec4eb8cf4f3d5722af
SUMO_UV="${SUMO_UV:-$SUMO_TOOLS/uv}"
SUMO_SCCACHE_VERSION=v0.18.0
SUMO_SCCACHE_SHA256=45f1447fbe231e3037bde351ef70677dd212216c8d62ae7ca409fecc4d6acc89
SUMO_SCCACHE_TARBALL="${SUMO_SCCACHE_TARBALL:-$SUMO/cache/downloads/sccache-$SUMO_SCCACHE_VERSION/sccache-$SUMO_SCCACHE_VERSION-x86_64-unknown-linux-musl.tar.gz}"
SUMO_POWERSHELL="${SUMO_POWERSHELL:-/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe}"

# Windows form of a path (D:\...), for Windows programs.
sumo_win_path() { wslpath -w "$1" 2>/dev/null || printf '%s' "$1"; }
SUMO_RUN_DIR_WIN="${SUMO_RUN_DIR_WIN:-$(sumo_win_path "$SUMO_RUN_DIR")}"

# Every Sumo a test starts keeps the assistant's data (providers, sign-ins, chats) in a scratch folder. Without
# SUMO_DIR that data is the user's own ~/.sumo, which every Sumo they run shares. Only test launchers call this;
# a caller that set SUMO_DIR keeps its folder. `linux`: for a Linux Sumo, which has its own folder (a Windows Sumo's
# database key opens nothing there), on the build disk (SQLite's shared memory needs a Linux file system).
SUMO_TEST_DATA_DIR="${SUMO_TEST_DATA_DIR:-$SUMO/build/test-profiles/sumo-dir}"
sumo_use_test_data() {
  if [[ "${1:-}" == linux ]]; then
    export SUMO_DIR="${SUMO_DIR:-$SUMO_BUILD/tmp/test-sumo-dir}"
    mkdir -p "$SUMO_DIR"
    return
  fi
  if [[ -z "${SUMO_DIR:-}" ]]; then
    mkdir -p "$SUMO_TEST_DATA_DIR"
    export SUMO_DIR="$(sumo_win_path "$SUMO_TEST_DATA_DIR")"
  fi
  [[ ":${WSLENV:-}:" == *":SUMO_DIR:"* ]] || export WSLENV="${WSLENV:+$WSLENV:}SUMO_DIR"
}

# sumo_test_python: the test scripts' Python needs websocket-client: this machine's venv first (SUMO_PY_VENV). Returns 1
# with the reason on stdout when it is missing, so a test stops there, never a page of FAILs that are an import error.
sumo_test_python() {
  [[ -n "${SUMO_PY_VENV:-}" && -x "$SUMO_PY_VENV/bin/python3" ]] && export PATH="$SUMO_PY_VENV/bin:$PATH"
  python3 -c 'import websocket' 2>/dev/null && return
  echo "test python: $(command -v python3) has no websocket-client (set SUMO_PY_VENV)"; return 1
}

# Chromium version of the tree (a.0.c.d from chrome/VERSION). MINOR is Sumo's release field (Chromium keeps it 0):
# an official build writes its release number there (sumo_set_release_minor), so it is printed as 0 here.
sumo_chromium_version() {
  awk -F= '/^MAJOR/{a=$2}/^BUILD/{c=$2}/^PATCH/{d=$2}END{print a".0."c"."d}' \
    "${1:-$CHROMIUM_SRC}/chrome/VERSION"
}

# sumo_binary_version [src]: the version the built sumo.exe carries, MINOR included (160.2.8195.35 in an official
# build of release 2): the name of the folder beside it that holds SumoServer.
sumo_binary_version() {
  awk -F= '/^MAJOR/{a=$2}/^MINOR/{b=$2}/^BUILD/{c=$2}/^PATCH/{d=$2}END{print a"."b"."c"."d}' \
    "${1:-$CHROMIUM_SRC}/chrome/VERSION"
}

# sumo_set_release_minor <n>: chrome/VERSION's MINOR = n. The installers (mini_installer, Sparkle,
# MSIX) compare the four-part version, so a fix release on the same Chromium must raise it: an official build of
# release n is MAJOR.n.BUILD.PATCH; every other build is MAJOR.0.BUILD.PATCH. Written only when it changes.
sumo_set_release_minor() {
  local f="${CHROMIUM_SRC}/chrome/VERSION" n="${1:?release number}"
  grep -qx "MINOR=$n" "$f" || perl -i -pe "s/^MINOR=.*/MINOR=$n/" "$f"   # perl: sed -i differs on a Mac
}

# sumo_release_tree_clean: a numbered release is built only from committed code, so its tag is what ships. The build
# reads these paths from the working tree, where other threads keep unfinished work; any change there stops it.
sumo_release_tree_clean() {
  local dirty
  dirty=$(git -C "$SUMO_REPO" status --porcelain -- packages/link packages/browser/build_sumo_link.sh \
    packages/browser/chromium_patches packages/browser/chromium_files packages/browser/sumo/overlay \
    packages/browser/sumo/prep.py packages/browser/resources)
  [[ -z $dirty ]] || { printf 'a release builds only committed code; uncommitted:\n%s\n' "$dirty" >&2; return 1; }
}

# sumo_official_gn_args: the GN args of an official build (SUMO_OFFICIAL=1, Amplified Architect's releases only), the
# same on every OS: sumo_official_build turns on what Sumo updates by itself, with the public key that verifies it
# (SUMO_UPDATE_PUBLIC_KEY, base64 Ed25519), the notices keys and Sumo's release number (SUMO_RELEASE). What is missing
# goes to stderr, and it returns 1.
sumo_official_gn_args() {
  [[ "${SUMO_UPDATE_PUBLIC_KEY:-}" =~ ^[A-Za-z0-9+/]{43}=$ ]] \
    || { echo "SUMO_OFFICIAL=1 needs SUMO_UPDATE_PUBLIC_KEY (base64 Ed25519 public key)" >&2; return 1; }
  # The notices keys (the one in use, then the spare), never the update key.
  [[ "${SUMO_NOTICES_PUBLIC_KEYS:-}" =~ ^[A-Za-z0-9+/]{43}=,[A-Za-z0-9+/]{43}=$ ]] \
    || { echo "SUMO_OFFICIAL=1 needs SUMO_NOTICES_PUBLIC_KEYS (two base64 Ed25519 public keys, comma between)" >&2; return 1; }
  [[ ",${SUMO_NOTICES_PUBLIC_KEYS}," != *",${SUMO_UPDATE_PUBLIC_KEY},"* ]] \
    || { echo "SUMO_NOTICES_PUBLIC_KEYS must not hold the update key" >&2; return 1; }
  [[ "${SUMO_RELEASE:-}" =~ ^[0-9]+$ ]] || { echo "SUMO_OFFICIAL=1 needs SUMO_RELEASE (a number)" >&2; return 1; }
  # An agent CRX signed with a contributor's developer key (build_sumo_agent.sh without Sumo's key) is no release.
  [[ ! -s "${SUMO_REPO}/packages/browser/resources/binaries/sumo_agent/extension_id" ]] \
    || { echo "the agent CRX is signed with a developer key: an official build needs Sumo's" >&2; return 1; }
  cat <<EOF
# Official build (SUMO_OFFICIAL=1)
sumo_official_build = true
sumo_update_public_key = "${SUMO_UPDATE_PUBLIC_KEY}"
sumo_notices_public_keys = [ "${SUMO_NOTICES_PUBLIC_KEYS%,*}", "${SUMO_NOTICES_PUBLIC_KEYS#*,}" ]
sumo_release_number = ${SUMO_RELEASE}
EOF
}

# sumo_gn_args <file.gn>: a build's GN args: the file, the official build's (SUMO_OFFICIAL=1), and a contributor's
# agent extension ID (build_sumo_agent.sh without Sumo's key signs the CRX with a developer key).
sumo_gn_args() {
  local official id_file="${SUMO_REPO}/packages/browser/resources/binaries/sumo_agent/extension_id"
  cat "$1"
  if [[ "${SUMO_OFFICIAL:-0}" == 1 ]]; then
    official="$(sumo_official_gn_args)" || return 1
    printf '%s\n' "${official}"
  fi
  if [[ -s "${id_file}" ]]; then
    printf '# Contributor build: the agent CRX is signed with a developer key\nsumo_agent_extension_id = "%s"\n' "$(cat "${id_file}")"
  fi
}

# Changing any of these in a built out dir recompiles everything.
SUMO_COMPILE_WIDE_ARGS="is_official_build is_debug is_component_build symbol_level use_thin_lto is_cfi chrome_pgo_phase
pgo_data_path optimize_for_size dcheck_always_on target_cpu v8_enable_builtins_optimization"

# Reads "key = value" or "key:value" args.
sumo_compile_settings() {
  local k
  for k in ${SUMO_COMPILE_WIDE_ARGS}; do
    sed -nE "s/[[:space:]]*#.*$//; s/^[[:space:]]*${k}[[:space:]]*[=:][[:space:]]*(.*[^[:space:]])[[:space:]]*$/${k}=\1/p" <<<"$1"
  done | sort
}

# Fails if they differ from the out dir's last full build, unless SUMO_FULL_COMPILE=1.
sumo_compile_settings_check() {
  local rec="$1/sumo-compile-settings.txt" now
  [[ -f "${rec}" ]] || return 0
  now="$(sumo_compile_settings "$2")"
  [[ "${now}" == "$(cat "${rec}")" ]] && return 0
  [[ "${SUMO_FULL_COMPILE:-0}" == 1 ]] && return 0
  echo "compile-wide args differ from the last finished build in $1: every C++ file would compile again"
  diff <(cat "${rec}") <(printf '%s\n' "${now}") | sed -n 's/^< /  was: /p; s/^> /  now: /p'
  echo "build with the recorded args, or set SUMO_FULL_COMPILE=1 for the full compile"
  return 1
}

# Call only after a full build succeeds.
sumo_compile_settings_save() { sumo_compile_settings "$2" > "$1/sumo-compile-settings.txt"; }

# The out dir name follows the tree's Chromium major (Win155, Win159, ...).
if [[ -z "${SUMO_OUT_NAME:-}" && -f "$CHROMIUM_SRC/chrome/VERSION" ]]; then
  SUMO_OUT_NAME="Win$(awk -F= '/^MAJOR/{print $2}' "$CHROMIUM_SRC/chrome/VERSION")"
fi
export SUMO SUMO_REPO SUMO_SCRIPTS SUMO_LOGS SUMO_BUILD CHROMIUM_SRC SUMO_RUN_DIR SUMO_RUN_DIR_WIN \
  SUMO_OUT_NAME SUMO_POWERSHELL SUMO_TEST_DATA_DIR

# The build tree must be where it is meant to be. With a VHDX build disk
# (SUMO_BUILD_DISK_TASK), never build into the empty mountpoint on the root disk: if the
# disk is missing, ask Windows to attach it (on-demand run of the task) and wait up to a
# minute; then fail loudly.
sumo_build_disk() {
  if [[ -z "${SUMO_BUILD_DISK_TASK:-}" ]]; then
    mkdir -p "$SUMO_BUILD"; return
  fi
  _sumo_disk_up() { mountpoint -q "$SUMO_BUILD" && [[ -f "$SUMO_BUILD/.sumo-build-disk" ]]; }
  _sumo_disk_up && return 0
  echo "[sumo] build disk not mounted at $SUMO_BUILD: running the Windows task $SUMO_BUILD_DISK_TASK" >&2
  /mnt/c/Windows/System32/schtasks.exe /run /tn "$SUMO_BUILD_DISK_TASK" >/dev/null 2>&1
  local i
  for i in $(seq 1 30); do sleep 2; _sumo_disk_up && return 0; done
  echo "[sumo] FATAL: the build disk is not mounted at $SUMO_BUILD (task $SUMO_BUILD_DISK_TASK)." >&2
  [[ -n "${SUMO_BUILD_DISK_HELP:-}" ]] && echo "[sumo]   $SUMO_BUILD_DISK_HELP" >&2
  return 1
}

# Chromium's hermetic Windows toolchain (docs/win_cross.md): our packaged VS + SDK,
# unpacked by build/vs_toolchain.py into src/third_party/depot_tools/win_toolchain/vs_files
# under ciopfs (case-insensitive). No vcvarsall, no WSL interop, no /mnt/c at build time.
# Checks that the package matches what this Chromium expects (SDK, VS year).
sumo_toolchain_env() {
  local src="${1:-$CHROMIUM_SRC}" tc want_hash want_sdk want_vs have
  tc=$(tr -d '[:space:]' < "$SUMO_TOOLCHAIN_DIR/CURRENT" 2>/dev/null)
  if [[ -z "$tc" || ! -f "$SUMO_TOOLCHAIN_DIR/$tc.zip" ]]; then
    echo "[sumo] FATAL: no packaged Windows toolchain in $SUMO_TOOLCHAIN_DIR (CURRENT -> <hash>.zip)." >&2
    echo "[sumo]   Make it on Windows: python $(sumo_win_path "$SUMO_SCRIPTS/windows/package-win-toolchain.py")" >&2
    return 1
  fi
  want_hash=$(sed -n "s/^TOOLCHAIN_HASH = '\(.*\)'/\1/p" "$src/build/vs_toolchain.py")
  want_sdk=$(sed -n "s/^SDK_VERSION = '\(.*\)'/\1/p" "$src/build/vs_toolchain.py")
  want_vs=$(grep -m1 -oE "\('20[0-9]{2}', '[0-9.]+'\)" "$src/build/vs_toolchain.py" | cut -d"'" -f2)
  have=$(python3 -c 'import json,sys; m=json.load(open(sys.argv[1])); print(m["sdk"], m["vs"])' "$SUMO_TOOLCHAIN_DIR/$tc.json")
  if [[ -z "$want_hash" || "$have" != "$want_sdk $want_vs" ]]; then
    echo "[sumo] FATAL: Chromium $(sumo_chromium_version "$src") wants VS $want_vs + SDK $want_sdk; the packaged toolchain $tc has '$have'." >&2
    echo "[sumo]   Install that SDK/VS on Windows, then repackage: package-win-toolchain.py --sdk $want_sdk" >&2
    return 1
  fi
  unset GYP_MSVS_OVERRIDE_PATH GYP_MSVS_VERSION WINDOWSSDKDIR vs2026_install vs2022_install VCVARS_VER
  export DEPOT_TOOLS_WIN_TOOLCHAIN=1
  export DEPOT_TOOLS_WIN_TOOLCHAIN_BASE_URL="$SUMO_TOOLCHAIN_DIR"
  export "GYP_MSVS_HASH_${want_hash}=${tc}"
}

# Mount ciopfs and unpack/verify the toolchain (quick when already in place: the
# hash check reads the saved timestamps).
sumo_toolchain_ready() {
  local src="${1:-$CHROMIUM_SRC}"
  sumo_toolchain_env "$src" || return 1
  (cd "$src" && CHROME_HEADLESS=1 python3 build/vs_toolchain.py update --force) || {
    echo "[sumo] FATAL: build/vs_toolchain.py update failed (toolchain unpack / ciopfs mount)" >&2; return 1; }
}

# sccache: compile cache next to the tree. Installed from the checksummed release
# tarball (github.com/mozilla/sccache/releases), kept under $SUMO/cache/downloads.
sumo_sccache_env() {
  local dir=$SUMO_TOOLS/sccache-$SUMO_SCCACHE_VERSION
  if [[ ! -x "$dir/sccache" ]]; then
    [[ -f "$SUMO_SCCACHE_TARBALL" ]] || { echo "[sumo] FATAL: missing $SUMO_SCCACHE_TARBALL" >&2; return 1; }
    echo "$SUMO_SCCACHE_SHA256  $SUMO_SCCACHE_TARBALL" | sha256sum -c --quiet - || return 1
    mkdir -p "$dir" && tar -xzf "$SUMO_SCCACHE_TARBALL" -C "$dir" --strip-components=1 \
      --wildcards '*/sccache' && chmod 755 "$dir/sccache" || return 1
  fi
  export PATH="$dir:$PATH"
  export SCCACHE_DIR=$SUMO_BUILD/sccache
  export SCCACHE_CACHE_SIZE=${SCCACHE_CACHE_SIZE:-80G}
  export SCCACHE_IDLE_TIMEOUT=${SCCACHE_IDLE_TIMEOUT:-900}
  export SCCACHE_ERROR_LOG=$SUMO_LOGS/sccache-server.log
  export SCCACHE_SERVER_PORT=${SCCACHE_SERVER_PORT:-4226}
  mkdir -p "$SCCACHE_DIR"
}

# Is the sccache server listening? Ask before talking to it: under WSL a connect to a
# closed loopback port can be dropped instead of refused, so a client call with no
# server waits ~2 min for the TCP timeout before it starts one.
sumo_sccache_running() { ss -ltn 2>/dev/null | grep -q "127.0.0.1:${SCCACHE_SERVER_PORT:-4226} "; }

# Files of out/<dir> a run needs (no objects, no build state). Used for the run copy,
# the staged install and the portable zip, so the three stay identical.
SUMO_RUNTIME_EXCLUDES=(
  --exclude='obj/' --exclude='gen/' --exclude='*.pdb' --exclude='*.lib' --exclude='*.ninja'
  --exclude='.ninja_*' --exclude='args.gn' --exclude='build.ninja*' --exclude='toolchain.ninja'
  --exclude='*.o' --exclude='*.obj' --exclude='*.tlog' --exclude='*.exp' --exclude='*.map'
  --exclude='thinlto-cache/' --exclude='pyproto/' --exclude='*.stamp' --exclude='*test*.exe'
  --exclude='*_unittests*' --exclude='*.rsp' --exclude='newlib_pnacl*' --exclude='gcapi_test*'
  --exclude='*.sumo-old'
)

# Helpers that keep running after Sumo's window closes: SumoLink in the tray, and its Tor. Windows will not
# overwrite a running .exe but does rename one, so a copy into a staged Sumo first moves each aside
# (<name>.exe.<time>.sumo-old; the copies above never touch those, one may still run), and the new browser's
# helper then replaces the running older one (cmd/sumo-link shouldStart; release-plan §1 "Ports and keys").
# Nobody stops SumoLink by hand. Each staging deletes the moved-aside files no longer in use.
SUMO_RUNNING_HELPERS=(SumoLink/sumo-link.exe SumoTor/tor.exe SumoTor/lyrebird.exe)
sumo_move_running_aside() {  # sumo_move_running_aside <staged Application dir>
  local dest=$1 f old
  for f in "${SUMO_RUNNING_HELPERS[@]}"; do
    for old in "$dest/$f".*.sumo-old; do
      [[ -e "$old" ]] && { rm -f "$old" 2>/dev/null || true; }   # one still running stays until the next time
    done
    [[ -f "$dest/$f" ]] || continue
    mv "$dest/$f" "$dest/$f.$(date +%s).sumo-old" || return 1
  done
}
