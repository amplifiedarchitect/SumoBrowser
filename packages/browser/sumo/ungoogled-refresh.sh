#!/usr/bin/env bash
# ungoogled-refresh.sh — re-copy the ungoogled-chromium patches listed in
# series_patches/series from another ungoogled-chromium tag (e.g. after a Chromium
# update), so Sumo keeps using their maintained versions. Read-only clone, push off.
#
#   bash sumo/ungoogled-refresh.sh 156.0.8078.47-1
#
# Then run sumo/prep.py: it applies the series before chromium_patches and fails on
# a patch that no longer applies. Commit series_patches/ with the new tag.
set -euo pipefail
TAG="${1:?usage: ungoogled-refresh.sh <ungoogled-chromium tag, e.g. 155.0.8059.39-1>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"          # packages/browser
SERIES="$HERE/series_patches/series"
CACHE="${SUMO:-$(cd "$HERE/../../.." && pwd)}/cache/ungoogled/uc-$TAG"   # SUMO: the build workspace (default: the folder holding this repo)
if [[ ! -d "$CACHE/.git" ]]; then
  mkdir -p "$(dirname "$CACHE")"
  git clone -q --depth 1 --branch "$TAG" https://github.com/ungoogled-software/ungoogled-chromium.git "$CACHE"
  git -C "$CACHE" remote set-url --push origin DISABLED://
fi
n=0
while read -r p; do
  [[ -f "$CACHE/patches/$p" ]] || { echo "✗ $p is not in ungoogled-chromium $TAG"; exit 1; }
  cp "$CACHE/patches/$p" "$HERE/series_patches/$p"; n=$((n + 1))
done < <(sed 's/#.*//' "$SERIES" | awk 'NF{print $1}' | grep -E '^(core|extra)/')
cp "$CACHE/LICENSE" "$HERE/series_patches/core/LICENSE.ungoogled-chromium"
sed -i -E "s/(maintained patches, copied verbatim from tag )[0-9.]+-[0-9]+/\1$TAG/" "$SERIES"
echo "copied $n ungoogled-chromium patch(es) from $TAG; now run sumo/prep.py and commit series_patches/"
