#!/usr/bin/env bash
# stage-shields-vendor.sh — (re)stage the Sumo Shields adblock vendor tree into
# chromium-src. Run this ONCE after a Chromium sync (which restores a
# pristine chromium and would otherwise wipe the vendored Rust engine), BEFORE
# the compile. Idempotent: safe to re-run.
#
# What it stages (the bulky / derived parts of the adblock port):
#   1. Brave's adblock-rust dependency closure  -> chromium-src/src/brave/third_party/rust
#   2. The cxx FFI bridge + domain resolver      -> chromium-src/src/brave/components/brave_shields/core/common/adblock
#   3. //brave/* visibility on the brave rust tree and on the chromium crates it reuses
#   4. Brave's 4 rust feature patches (regex_automata, bitflags, serde, syn)
#   5. sumo_shields visibility carve-out on the rust_lib + adblock group
#
# The Sumo-native C++ component (chrome/browser/sumo_shields/) and the two
# chromium edits (chrome_content_browser_client.cc, chrome/browser/BUILD.gn) are
# persisted via the fork's normal chromium_files/chromium_patches mechanism, not
# here.
#
# REQUIRES: brave-core checked out at a release built on the tree's Chromium major (its
# package.json "chrome" tag; checked below), at $SUMO_BRAVE_CORE (sumo/scripts/sumo-paths.sh).

set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
BRAVE="${SUMO_BRAVE_CORE:-$(cd "$REPO/.." && pwd)/brave-core}"
SRC="${SUMO_CHROMIUM_SRC:?set SUMO_CHROMIUM_SRC to the Chromium src/ tree (sumo/prep.py does)}"
ADBLK_REL="components/brave_shields/core/common/adblock"

say() { echo "[stage-shields] $*"; }

[ -d "$BRAVE/third_party/rust" ] || { echo "FATAL: brave-core not found at $BRAVE"; exit 1; }
[ -d "$SRC" ] || { echo "FATAL: chromium-src not found at $SRC"; exit 1; }

# brave-core's adblock bridge and rust closure are written against its own Chromium. The
# major comes from the repo's CHROMIUM_VERSION (prep checks the tree against it; $SRC may be
# prep's staging repo, which holds only the files prep touches).
want=$(awk -F= '/^MAJOR/{print $2}' "$REPO/packages/browser/CHROMIUM_VERSION")
have=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["config"]["projects"]["chrome"]["tag"])' "$BRAVE/package.json")
[ "${have%%.*}" = "$want" ] || { echo "FATAL: brave-core at $BRAVE is built on Chromium $have; the tree is $want. Check out the brave-core release whose package.json pins Chromium $want."; exit 1; }
say "brave-core $(git -C "$BRAVE" describe --tags 2>/dev/null || echo '?') (Chromium $have)"

# --- 1. Brave adblock-rust vendor tree -------------------------------------
say "copying brave/third_party/rust ($(du -sh "$BRAVE/third_party/rust" | cut -f1))..."
mkdir -p "$SRC/brave/third_party"
rm -rf "$SRC/brave/third_party/rust"
cp -a "$BRAVE/third_party/rust" "$SRC/brave/third_party/rust"

# --- 2. cxx FFI bridge + resolver ------------------------------------------
say "copying cxx FFI bridge + resolver..."
mkdir -p "$SRC/brave/$ADBLK_REL"
cp -a "$BRAVE/$ADBLK_REL/rs"       "$SRC/brave/$ADBLK_REL/"
cp -a "$BRAVE/$ADBLK_REL/resolver" "$SRC/brave/$ADBLK_REL/"
cp -a "$BRAVE/$ADBLK_REL/BUILD.gn" "$SRC/brave/$ADBLK_REL/"

# --- 3. visibility widening (brave tree + reused chromium crates) ----------
# Brave's patches first: they expect Chromium's pristine crate BUILD.gn files,
# which the visibility widening below edits.
say "applying brave rust feature patches..."
# Start from Chromium's pristine crate files every run (idempotent: the patches and
# the widening below both edit them; no Sumo patch touches third_party/rust).
git -C "$SRC" checkout -q -- third_party/rust
# Every third_party-rust-*-BUILD.gn.patch of this Brave release (feature flags the
# adblock-rust closure needs; the set changes per release, so never hardcode it).
# The serde_json_lenient "wrapper" patches change Chromium's own JSON parser and
# are not needed for adblock: skipped.
for patch in "$BRAVE"/patches/third_party-rust-*-BUILD.gn.patch; do
  name=$(basename "$patch")
  case "$name" in *-wrapper-*) say "  skip $name (Chromium JSON wrapper)"; continue ;; esac
  if git -C "$SRC" apply --reverse --check "$patch" >/dev/null 2>&1; then
    say "  $name already applied"
  elif git -C "$SRC" apply --check "$patch" >/dev/null 2>&1; then
    git -C "$SRC" apply "$patch" && say "  applied $name"
  else
    say "FATAL: $name does not apply to this Chromium (Brave ref mismatch?)"; exit 1
  fi
done
say "widening visibility for //brave/* ..."
python3 - "$SRC" <<'PY'
import os, re, sys
SRC = sys.argv[1]
TOKEN = 'visibility = [ "//third_party/rust/*" ]'
REPL  = 'visibility = [\n    "//third_party/rust/*",\n    "//brave/*",\n  ]'

# 3a. brave rust tree: any chromium-style visibility -> add //brave/*
for dp, _, fs in os.walk(os.path.join(SRC, "brave/third_party/rust")):
    if "BUILD.gn" in fs:
        p = os.path.join(dp, "BUILD.gn")
        t = open(p, encoding="utf-8", errors="replace").read()
        if TOKEN in t and '"//brave/*"' not in t:
            open(p, "w", encoding="utf-8").write(t.replace(TOKEN, REPL))

# 3b. chromium crates the brave tree references must allow //brave/*
refs = set()
for dp, _, fs in os.walk(os.path.join(SRC, "brave/third_party/rust")):
    if "BUILD.gn" in fs:
        t = open(os.path.join(dp, "BUILD.gn"), encoding="utf-8", errors="replace").read()
        for m in re.finditer(r'(?<!/brave)//third_party/rust/([A-Za-z0-9_]+/[A-Za-z0-9_]+):', t):
            refs.add(m.group(1))
for c in sorted(refs):
    bg = os.path.join(SRC, "third_party/rust", c, "BUILD.gn")
    if not os.path.exists(bg):
        continue
    t = open(bg, encoding="utf-8", errors="replace").read()
    if TOKEN in t and '"//brave/*"' not in t:
        open(bg, "w", encoding="utf-8").write(t.replace(TOKEN, REPL))
print("  visibility widening done")
PY

# --- 4. Brave rust feature patches -----------------------------------------

# --- 5. sumo_shields visibility carve-out ----------------------------------
say "adding sumo_shields visibility carve-out..."
python3 - "$SRC/brave/$ADBLK_REL" <<'PY'
import sys
base = sys.argv[1]
# rs/BUILD.gn: allow //chrome/browser/sumo_shields:* on rust_lib
rs = base + "/rs/BUILD.gn"
t = open(rs).read()
if "//chrome/browser/sumo_shields" not in t:
    t = t.replace(
        '    "//brave/components/brave_shields/core/common/adblock/resolver",\n  ]',
        '    "//brave/components/brave_shields/core/common/adblock/resolver",\n'
        '    "//chrome/browser/sumo_shields:*",\n  ]', 1)
    open(rs, "w").write(t)
# adblock group: allow //chrome/browser/sumo_shields:* on the group
grp = base + "/BUILD.gn"
t = open(grp).read()
if "//chrome/browser/sumo_shields" not in t:
    t = t.replace(
        'group("adblock") {\n  visibility = [\n',
        'group("adblock") {\n  visibility = [\n    "//chrome/browser/sumo_shields:*",\n', 1)
    open(grp, "w").write(t)
print("  carve-out done")
PY

# --- 6. cosmetic/scriptlet data (YouTube ad blocking) ----------------------
# These two are committed in the fork's chromium_files (so `--prep` stages them
# next to the exe), but they are DERIVED from brave-core/adblock-rust and can be
# refreshed here from the upstream lists. Safety net: ensure they exist.
# --- 7. The sync chain's crypto libraries (research/sync-port-manifest.md) --
# BIP39 seed words (libwally-core, BSD-MIT) and Ed25519 signing (TweetNaCl, MPL-2.0),
# unchanged, at the commits brave-core's DEPS pins. They sit where Brave's gclient puts
# them; fetched there once if missing.
for spec in third_party/bip39wally-core-native vendor/bat-native-tweetnacl; do
  if [ ! -f "$BRAVE/$spec/BUILD.gn" ]; then
    line=$(grep -F "\"$spec\":" "$BRAVE/DEPS" | head -1)
    url=${line#*: \"}; url=${url%%@*}; rev=${line##*@}; rev=${rev%%\"*}
    [ -n "$url" ] && [ -n "$rev" ] || { echo "FATAL: $spec not in $BRAVE/DEPS"; exit 1; }
    say "fetching $spec at ${rev:0:8}"
    git init -q "$BRAVE/$spec"
    git -C "$BRAVE/$spec" fetch -q --depth 1 "$url" "$rev"
    git -C "$BRAVE/$spec" checkout -q FETCH_HEAD
  fi
  mkdir -p "$SRC/brave/$(dirname "$spec")"
  rm -rf "$SRC/brave/$spec"
  cp -a "$BRAVE/$spec" "$SRC/brave/$spec"
  rm -rf "$SRC/brave/$spec/.git"
done
say "  sync crypto staged (bip39wally-core, tweetnacl)"

say "DONE. Shields vendor tree staged (brave-core $(git -C "$BRAVE" describe --tags 2>/dev/null))."
