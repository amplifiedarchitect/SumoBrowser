#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# fetch-sparkle.sh — Sparkle, the updater inside Sumo for Mac, from its own GitHub release, checked against the
# SHA-256 below. Stages the framework and its license where the build picks them up (git-ignored):
#   packages/browser/resources/binaries/sparkle/
# prep copies them to third_party/sparkle (copy_resources.yaml). A new version: change both lines, run this, build.
#
# Usage: fetch-sparkle.sh
set -euo pipefail
VERSION=2.11.1
SHA256=d1ab0b72bb04127d1bc3c530a65521a69399149c772d18937e4b5a18a73ade98

source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
NAME=Sparkle-$VERSION.tar.xz
DL=$SUMO/cache/downloads/$NAME
DEST=$SUMO_REPO/packages/browser/resources/binaries/sparkle

mkdir -p "$(dirname "$DL")"
[[ -s $DL ]] || { curl -fsSL -o "$DL.part" "https://github.com/sparkle-project/Sparkle/releases/download/$VERSION/$NAME" && mv "$DL.part" "$DL"; }
echo "$SHA256  $DL" | sha256sum -c --quiet -

rm -rf "$DEST" && mkdir -p "$DEST"
tar -xJf "$DL" -C "$DEST" ./Sparkle.framework ./LICENSE
echo "[fetch-sparkle] Sparkle $VERSION at $DEST"
