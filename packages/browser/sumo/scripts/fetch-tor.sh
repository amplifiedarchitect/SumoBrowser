#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# fetch-tor.sh — Tor for Sumo's Tor windows, from the Tor Project and nobody else.
# Downloads the Tor Expert Bundle for the platform from dist.torproject.org, checks its
# OpenPGP signature against the Tor Browser Developers signing key (primary fingerprint
# pinned below; the key comes over the Tor Project's own WKD), and stages tor (tor.exe on
# Windows; on Linux the tor binary and the libraries the bundle ships beside it), lyrebird (the
# bundle's bridge helper: obfs4, snowflake, webtunnel) and pt_config.json (its built-in bridges),
# the geoip files and the bundle's license texts where the build picks them up:
#   packages/browser/resources/binaries/sumo_tor/<platform>/   (ignored by git)
# prep copies that into chrome/browser/sumo_tor/bin (copy_resources.yaml); the build puts
# it in <out>/SumoTor/, next to sumo.exe. No Brave or Google server is involved.
#
# Usage: fetch-tor.sh <Tor Browser version, e.g. 15.0.26> [windows-x64|linux-x64|macos-x64|macos-arm64|android-arm64]
#        (default windows-x64; run again for a Tor update, then prep + build; the version
#        and hashes land in SUMO_TOR_VERSION next to tor)
set -euo pipefail

VER=${1:?usage: fetch-tor.sh <tor-browser-version> [windows-x64|linux-x64|macos-x64|macos-arm64|android-arm64]}
PLATFORM=${2:-windows-x64}
case "$PLATFORM" in
  windows-x64) BUNDLE=windows-x86_64 ;;
  linux-x64)   BUNDLE=linux-x86_64 ;;
  macos-x64)   BUNDLE=macos-x86_64 ;;    # Sumo for Mac (Intel), in the framework's Resources/SumoTor
  macos-arm64) BUNDLE=macos-aarch64 ;;   # Sumo for Mac (Apple silicon)
  android-arm64) BUNDLE=android-aarch64 ;;   # Sumo Link on the phone
  *) echo "[fetch-tor] unknown platform $PLATFORM (windows-x64, linux-x64, macos-x64, macos-arm64 or android-arm64)" >&2; exit 2 ;;
esac
KEY_FPR=EF6E286DDA85EA2A4BA7DE684E2C6E8793298290   # Tor Browser Developers (signing key)
WKD_URL='https://openpgpkey.torproject.org/.well-known/openpgpkey/torproject.org/hu/kounek7zrdx745qydx6p59t9mqjpuhdf?l=torbrowser'
NAME=tor-expert-bundle-$BUNDLE-$VER.tar.gz
BASE=https://dist.torproject.org/torbrowser/$VER
PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"     # packages/browser
SUMO="${SUMO:-$(cd "$PKG/../../.." && pwd)}"                 # build workspace: the folder holding the repo
DL=$SUMO/cache/downloads/tor-$VER
DEST=$PKG/resources/binaries/sumo_tor/$PLATFORM

say() { echo "[fetch-tor] $*"; }
mkdir -p "$DL"
for f in "$NAME" "$NAME.asc"; do
  if [[ ! -s "$DL/$f" ]]; then
    curl -fsSL --max-time 600 -o "$DL/$f.part" "$BASE/$f"
    mv -f "$DL/$f.part" "$DL/$f"
  fi
done

GNUPGHOME=$(mktemp -d)
export GNUPGHOME
trap 'rm -rf "$GNUPGHOME"' EXIT
curl -fsSL --max-time 60 -o "$GNUPGHOME/key" "$WKD_URL"
gpg --batch --quiet --import "$GNUPGHOME/key" 2>/dev/null
# VALIDSIG's last field is the primary key fingerprint: it must be the pinned one.
if ! gpg --batch --status-fd 1 --verify "$DL/$NAME.asc" "$DL/$NAME" 2>/dev/null \
     | grep -qE "^\[GNUPG:\] VALIDSIG .* ${KEY_FPR}$"; then
  say "FAILED: $NAME is not signed by the Tor Browser Developers key $KEY_FPR"
  exit 1
fi
say "signature OK (Tor Browser Developers, $KEY_FPR)"

WORK=$(mktemp -d)
trap 'rm -rf "$GNUPGHOME" "$WORK"' EXIT
tar -xzf "$DL/$NAME" -C "$WORK" tor data/geoip data/geoip6 docs
# The license texts of what tor links (docs/; the Linux bundle has no zlib text: its tor uses none).
LICENSES=(); for l in tor libevent openssl zlib lyrebird; do [[ -f "$WORK/docs/$l.txt" ]] && LICENSES+=("$l"); done
rm -rf "$DEST"
mkdir -p "$DEST"
PT=$WORK/tor/pluggable_transports
if [[ $PLATFORM == windows-x64 ]]; then
  BINARIES=(tor.exe)
  cp "$PT/lyrebird.exe" "$WORK/tor/"; BINARIES+=(lyrebird.exe)
elif [[ $PLATFORM == android-arm64 ]]; then
  # tor as libTor.so (an executable named like a library: Android installs it into the app's native library
  # folder, the one place an app may run a binary from), as Tor Browser for Android ships it.
  BINARIES=(libTor.so)
else
  # The bundle's tor finds its libraries beside it (Linux RUNPATH $ORIGIN, macOS @executable_path);
  # the PT helpers stay out.
  BINARIES=(tor $(cd "$WORK/tor" && { ls *.so* *.dylib 2>/dev/null || true; }))
  cp "$PT/lyrebird" "$WORK/tor/"; BINARIES+=(lyrebird)
fi
if [[ $PLATFORM != android-arm64 ]]; then cp "$PT/pt_config.json" "$DEST/"; fi
for b in "${BINARIES[@]}"; do cp -P "$WORK/tor/$b" "$DEST/"; done
cp "$WORK/data/geoip" "$WORK/data/geoip6" "$DEST/"
for l in "${LICENSES[@]}"; do cp "$WORK/docs/$l.txt" "$DEST/LICENSE-$l.txt"; done
{
  echo "tor-browser $VER"
  echo "source $BASE/$NAME"
  echo "signed-by $KEY_FPR"
  (cd "$DEST" && sha256sum "${BINARIES[@]}" geoip geoip6 $([[ -f pt_config.json ]] && echo pt_config.json))
} > "$DEST/SUMO_TOR_VERSION"
say "staged at $DEST:"
cat "$DEST/SUMO_TOR_VERSION"
