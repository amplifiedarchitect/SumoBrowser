#!/usr/bin/env bash
# build_sumo_agent.sh — build the Sumo agent extension from this tree
# (packages/agent/apps/app), sign it into a CRX3 with Sumo's key, and
# stage it in resources/binaries/sumo_agent/ (ignored); sumo/prep.py copies it
# into the chromium bundled_extensions dir, where the extension loader installs
# it as the built-in component.
#
#   build_sumo_agent.sh            extension only
#   build_sumo_agent.sh --sign DIR OUT  only sign an unpacked extension DIR into OUT (the update test's newer CRX)
#   build_sumo_agent.sh --server   also compile the agent server (Windows and Linux) and
#                                  stage it where bos_build's copy step reads it
#   build_sumo_agent.sh --server-only  the agent server alone (SUMO_SERVER_TARGETS), the staged extension stays
#
# Run it after editing agent sources, or on a clean chromium tree, BEFORE the
# chromium build: gn fails fast if the CRX is missing. Reproduces the signed
# CRX so the binary never needs to be checked in. Heavy steps run under nice.
#
# Overrides: SUMO (the build workspace; default: the folder holding this repo),
# CHROMIUM_SRC (default $SUMO/chromium-src/src), KEY (default $SUMO/sigs/agent-crx-key.pem).
set -euo pipefail

BUILD_SERVER=0
BUILD_EXTENSION=1
SIGN_DIR=""; SIGN_OUT=""
if [ "${1:-}" = "--sign" ]; then SIGN_DIR="${2:?--sign DIR OUT}"; SIGN_OUT="${3:?--sign DIR OUT}"; shift 3; fi
for arg in "$@"; do
  case "$arg" in
    --server) BUILD_SERVER=1 ;;
    --server-only) BUILD_SERVER=1; BUILD_EXTENSION=0 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "✗ unknown argument: $arg"; exit 2 ;;
  esac
done

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SUMO="${SUMO:-$(cd "$REPO/.." && pwd)}"
AGENT_ROOT="$REPO/packages/agent"
APP="$AGENT_ROOT/apps/app"
DIST="$APP/dist/chrome-mv3"
KEY="${KEY:-$SUMO/sigs/agent-crx-key.pem}"     # out-of-repo; never copied
OUR_ID="ecofhaglfmcenbodjofeljcmbjidndea"      # sumo_agent_extension_id's default (kAgentExtensionId)
CHROMIUM_SRC="${CHROMIUM_SRC:-$SUMO/chromium-src/src}"
BUNDLE="$REPO/packages/browser/resources/binaries/sumo_agent"

# A contributor has no Sumo key: the agent is signed with a developer key of their own, made
# once outside the source, and its ID goes beside the CRX (extension_id), where prep.py and build-windows.sh /
# build-linux.sh read it (sumo_agent_extension_id). An official build refuses that file.
DEV=0
if [ ! -f "$KEY" ]; then
  DEV=1
  KEY="$SUMO/sigs/agent-dev-key.pem"
  if [ ! -f "$KEY" ]; then
    mkdir -p "$(dirname "$KEY")" && (umask 077 && openssl genrsa -out "$KEY" 2048 2>/dev/null)
    echo "made a developer key for the agent CRX: $KEY (no Sumo key at ${SUMO}/sigs/agent-crx-key.pem)"
  fi
fi
EXT_ID=$(openssl rsa -in "$KEY" -pubout -outform DER 2>/dev/null | sha256sum | cut -c1-32 | tr '0-9a-f' 'a-p')
[[ "$EXT_ID" =~ ^[a-p]{32}$ ]] || { echo "✗ cannot read the signing key: $KEY"; exit 1; }
(( DEV )) || [ "$EXT_ID" = "$OUR_ID" ] || { echo "✗ $KEY gives $EXT_ID, not Sumo's agent $OUR_ID"; exit 1; }
command -v bun >/dev/null || { echo "✗ bun not found"; exit 1; }

# Sumo names only (sumo/rename): the source must be sumoized before it is built, and
# every built bundle is checked again, so a BrowserOS string can't ship.
SUMOIZE="$REPO/packages/browser/sumo/rename/sumoize.py"
python3 "$SUMOIZE" --check -q > /tmp/sumoize-check.$$ 2>&1 || {
  cat /tmp/sumoize-check.$$; rm -f /tmp/sumoize-check.$$
  echo "✗ user-visible BrowserOS in the source: run python3 $SUMOIZE (or add an allow rule)"; exit 1; }
rm -f /tmp/sumoize-check.$$
dist_check() { python3 "$SUMOIZE" --dist "$@" || { echo "✗ built output names BrowserOS (above)"; exit 1; }; }

if [ ! -d "$AGENT_ROOT/node_modules" ]; then
  echo "[0] installing agent dependencies (frozen lockfile)…"
  # --ignore-scripts: the root postinstall would install lefthook git hooks.
  (cd "$AGENT_ROOT" && nice -n 15 bun install --frozen-lockfile --ignore-scripts)
fi

sign_crx() {  # sign_crx <unpacked dir> <out.crx>
python3 - "$KEY" "$1" "$2" "$EXT_ID" <<'PY'
import base64, hashlib, io, json, os, struct, subprocess, sys, zipfile
KEY, DIST, OUT, EXPECT = sys.argv[1:5]
pub = subprocess.run(["openssl","rsa","-in",KEY,"-pubout","-outform","DER"],
                     capture_output=True, check=True).stdout
crx_id = hashlib.sha256(pub).digest()[:16]
def ext_id(digest): return ''.join(chr(ord('a') + int(c, 16)) for c in digest.hex())
manifest = json.load(open(os.path.join(DIST, "manifest.json")))
if manifest.get("key") != base64.b64encode(pub).decode():  # a developer key: its public half is the manifest's key
    manifest["key"] = base64.b64encode(pub).decode()
    json.dump(manifest, open(os.path.join(DIST, "manifest.json"), "w"), indent=2)
key_id = ext_id(hashlib.sha256(base64.b64decode(manifest["key"])).digest()[:16])
assert key_id == EXPECT, f"manifest key gives {key_id}, expected {EXPECT}"
buf = io.BytesIO()
with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk(DIST):
        dirs.sort()
        for f in sorted(files):
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, DIST))
zd = buf.getvalue()
def vi(n):
    o = b''
    while True:
        b = n & 0x7f; n >>= 7; o += bytes([b | (0x80 if n else 0)])
        if not n: break
    return o
def bf(fld, d): return vi(fld << 3 | 2) + vi(len(d)) + d
sh = bf(1, crx_id)                                          # SignedData{crx_id}
ts = b"CRX3 SignedData\x00" + struct.pack("<I", len(sh)) + sh + zd
sig = subprocess.run(["openssl","dgst","-sha256","-sign",KEY],
                     input=ts, capture_output=True, check=True).stdout
hdr = bf(2, bf(1, pub) + bf(2, sig)) + bf(10000, sh)        # CrxFileHeader
open(OUT, 'wb').write(b"Cr24" + struct.pack("<I", 3) + struct.pack("<I", len(hdr)) + hdr + zd)
gid = ext_id(crx_id)
assert gid == EXPECT, f"id mismatch {gid} != {EXPECT}"
print(f"  signed {os.path.getsize(OUT)} bytes, id={gid}, version={manifest['version']}")
PY
}
if [ -n "$SIGN_DIR" ]; then sign_crx "$SIGN_DIR" "$SIGN_OUT"; exit 0; fi

if (( BUILD_EXTENSION )); then
  echo "[1/3] building agent extension (wxt, production)…"

  cd "$APP"
  rm -rf "$DIST"
  # Error reporting stays off: an empty DSN makes Sentry a no-op, and no Sentry
  # auth token means no source-map upload. Set here so a stray value in the
  # calling shell can never end up in the bundle. (Sumo has no analytics.)
  env VITE_PUBLIC_SENTRY_DSN= SENTRY_AUTH_TOKEN= \
      nice -n 15 bun run build
  [ -f "$DIST/manifest.json" ] || { echo "✗ no manifest at $DIST"; exit 1; }

  echo "[2/3] signing CRX3 with $( (( DEV )) && echo "the developer key ($EXT_ID)" || echo "our key" )…"
  mkdir -p "$BUNDLE"
  rm -f "$BUNDLE"/*.crx "$BUNDLE/extension_id"
  sign_crx "$DIST" "$BUNDLE/$EXT_ID.crx"
  (( DEV )) && echo "$EXT_ID" > "$BUNDLE/extension_id"

  cp "$APP/dist/THIRD_PARTY_LICENSES.txt" "$BUNDLE/"   # for the browser's license page
  echo "  -> $BUNDLE/$EXT_ID.crx"
  dist_check "$BUNDLE/$EXT_ID.crx"
fi

# use_check TARGET PROGRAM [UPDATE] — starts the compiled server and uses it as Sumo and a phone do; a FAIL
# stops the build. With UPDATE (a folder) the program runs that code instead of its own, as after an update. The tests run the source, and compiling can break a correct source. The program
# is its own Bun (BUN_BE_BUN), so the check runs where the program runs.
use_check() {
  local js="$AGENT_ROOT/dist/check-compiled-server.js" program="$2" update="${3:-}" version
  case "$1" in
    windows-x64) command -v wslpath >/dev/null || { echo "  (not started: $1 needs Windows)"; return 0; } ;;
    "linux-$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')") ;;
    *) echo "  (not started: $1 does not run here)"; return 0 ;;
  esac
  version=$(cd "$AGENT_ROOT/apps/server" && bun -p 'require("./package.json").version')
  (cd "$AGENT_ROOT" && bun build apps/server/scripts/check-compiled-server.ts --target=bun --minify \
    --external=node-pty --define 'process.env.NODE_ENV="production"' --outfile "$js" >/dev/null)
  if [ "$1" = windows-x64 ]; then
    js=$(wslpath -w "$js"); program=$(wslpath -w "$program"); [ -z "$update" ] || update=$(wslpath -w "$update")
  fi
  echo "  using the compiled server ($1${update:+, code of an update})…"
  WSLENV="BUN_BE_BUN:${WSLENV:-}" BUN_BE_BUN=1 timeout 180 "$2" "$js" "$program" "$version" ${update:+"$update"} </dev/null
}

if [ "$BUILD_SERVER" = 1 ]; then
  # SUMO_SERVER_TARGETS: the agent server's platforms (default Windows + Linux); a Mac build adds
  # "darwin-x64 darwin-arm64" (Bun cross-compiles them here).
  targets="${SUMO_SERVER_TARGETS:-windows-x64 linux-x64}"
  built="$AGENT_ROOT/dist/prod/server"
  echo "[3/3] compiling the agent server for $targets…"
  # --ci: no R2 and no Wine/rcedit metadata patch, which cannot run on WSL. Only local resources
  # (DB migrations) are staged. Telemetry keys are baked in empty by the
  # descriptor; NODE_ENV is forced to production. One run: every program and the update hold the same code.
  (cd "$AGENT_ROOT" && nice -n 15 bun scripts/build/server.ts --target="${targets// /,}" --ci)
  for target in $targets; do
    stage="$REPO/packages/browser/resources/binaries/sumo_server/$target"
    exe=""; [ "$target" = windows-x64 ] && exe=".exe"
    use_check "$target" "$built/$target/resources/bin/sumo_server$exe"          # before it is staged
    use_check "$target" "$built/$target/resources/bin/sumo_server$exe" "$built/code"
    rm -rf "$stage/resources"
    mkdir -p "$stage"
    cp -r "$built/$target/resources" "$stage/resources"
    # The program holds Bun and runs the ACP agents (Claude Code, Codex) with it: no second Bun ships
    # (packages/agent/apps/server/src/lib/agents/host-acp/bun-role.ts).
    echo "  -> $stage/resources/bin/sumo_server$exe"
    dist_check "$stage/resources/bin/sumo_server$exe"
  done
  # What an update holds: Sumo's own code, packed, which the installed program runs (apps/server/src/program.ts).
  stage="$REPO/packages/browser/resources/binaries/sumo_server/code"
  rm -rf "$stage" && mkdir -p "$stage"
  cp -r "$built/code/resources" "$stage/resources"
  echo "  -> $stage/resources/server.code.gz"
  dist_check "$stage/resources/server.code.gz"
else
  echo "[3/3] server skipped (pass --server to compile it)"
fi
if (( BUILD_EXTENSION )); then
  echo "[+] building the onboarding page bundle from source (upstream downloads it)…"
  # Copied into chrome/browser/sumo/onboarding/resources by sumo/prep.py
  # (copy_resources.yaml "Browser Onboarding Resources", required).
  (cd "$AGENT_ROOT" && nice -n 15 bun scripts/build/app-onboard.ts --ci)
  ONBOARD_STAGE="$REPO/packages/browser/resources/binaries/sumo_onboarding"
  rm -rf "$ONBOARD_STAGE" && mkdir -p "$ONBOARD_STAGE"
  cp -r "$AGENT_ROOT/dist/prod/app-onboard/universal/resources" "$ONBOARD_STAGE/resources"
  echo "  -> $ONBOARD_STAGE/resources"
  dist_check "$ONBOARD_STAGE/resources"
fi
echo "done"
