#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# sumo-targets.sh — ninja targets for Sumo's own code and the Chromium sources Sumo
# changes, so a build can compile them first and fail fast.
# Runs gn gen (build-windows.sh, or SUMO_TARGET_OS's build-linux.sh or build-mac.sh, with SUMO_GN_ONLY=1),
# then prints the targets.
# Usage: sumo-targets.sh [out-dir-name]
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
OUT_NAME="${1:-${SUMO_OUT_NAME:?usage: sumo-targets.sh <out-dir-name>}}"
SRC=$CHROMIUM_SRC
if [[ "${SUMO_TARGET_OS:-windows}" == linux ]]; then
  BUILDER=build-linux.sh OBJ=o LIB='a|rlib' LOGKIND=linux-build
elif [[ "${SUMO_TARGET_OS:-windows}" == macos ]]; then
  BUILDER=build-mac.sh OBJ=o LIB='a|rlib' LOGKIND=mac-build
else
  BUILDER=build-windows.sh OBJ=obj LIB='lib|rlib' LOGKIND=win-build
fi
SUMO_GN_ONLY=1 OUT_DIR="out/$OUT_NAME" bash "$SUMO_SCRIPTS/$BUILDER" >/dev/null 2>&1 \
  || { echo "gn gen failed (see the newest $SUMO_LOGS/$LOGKIND-*.log)" >&2; exit 1; }
export PATH="$DEPOT_TOOLS:$PATH"
# Sumo-owned and agent-layer objects, the adblock-rust crate, and every
# Chromium file Sumo patches (named from the patch set, so the list follows it).
patched=$(cd "$SUMO_REPO/packages/browser/chromium_patches" && find . -name '*.cc' -o -name '*.mm' \
  | sed 's#^\./##; s#\.cc$##; s#\.mm$##' | awk -F/ '{print $NF}' | sort -u | paste -sd'|' -)
candidates() { ninja -C "$SRC/out/$OUT_NAME" -t targets all 2>/dev/null | cut -d: -f1; }
candidates | grep -E \
  -e "^obj/chrome/(browser|renderer|common)/sumo_[a-z_]+/.*\.$OBJ\$" \
  -e "^obj/chrome/browser/sumo/.*\.$OBJ\$" \
  -e "^obj/chrome/browser/ui/sumo_ui/.*\.$OBJ\$" \
  -e "^obj/chrome/browser/extensions/api/sumo/.*\.$OBJ\$" \
  -e "^obj/brave/.*\.($LIB|$OBJ)\$" \
  -e "/brave_[a-z0-9_]+\.$OBJ\$" \
  -e "/($patched)\.$OBJ\$" \
  | grep -vE '_unittest|_browsertest|test_support|/test/' | sort -u | paste -sd' ' - \
  || [[ ${SUMO_TARGET_OS:-windows} == android ]]   # an APK may hold no Sumo source yet: an empty list
