#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# prep-stamp.sh — fingerprint of everything sumo/prep.py consumes: browser repo
# HEAD, Chromium HEAD, and the staged agent CRX, server binary and onboarding page
# bundle (built by build_sumo_agent.sh) and sumo-link.exe (build_sumo_link.sh). A build
# skips prep when the tree's stamp ($SUMO_PREP_STAMP, next to the tree) matches.
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
R=$SUMO_REPO/packages/browser/resources/binaries
ONBOARD=$( (cd $R/sumo_onboarding 2>/dev/null && find . -type f | LC_ALL=C sort | xargs -r sha1sum) | sha1sum | cut -c1-40)
# The tree serves one target OS at a time (prep.py --os, SUMO_TARGET_OS): a stamp of another OS never matches.
OS=${SUMO_TARGET_OS:-windows}
if [[ $OS == windows ]]; then
  BINS=("$R/sumo_server/windows-x64/resources/bin/sumo_server.exe" "$R/sumo_link/windows-x64/sumo-link.exe"
        "$R/sumo_tor/windows-x64/tor.exe")
  TAG=""
elif [[ $OS == android ]]; then
  BINS=()   # no desktop binary goes into an Android tree (prep.py --os android)
  TAG=" os=$OS"
else
  BINS=("$R/sumo_server/linux-x64/resources/bin/sumo_server" "$R/sumo_link/linux-x64/sumo-link" "$R/sumo_tor/linux-x64/tor")
  TAG=" os=$OS"
fi
sumo_release_tree_clean 2>/dev/null || TAG+=" uncommitted"   # a release never takes over a tree prepped from uncommitted code
echo "$(git -C "$SUMO_REPO" rev-parse HEAD) $(git -C "$CHROMIUM_SRC" rev-parse HEAD) $(sha1sum $R/sumo_agent/*.crx "${BINS[@]}" | awk '{print $1}' | paste -sd' ') $ONBOARD$TAG"
