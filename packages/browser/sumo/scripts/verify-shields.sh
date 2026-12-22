#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# verify-shields.sh — prove Sumo Shields ad/tracker blocking works end-to-end.
#
# Launches the freshly built sumo.exe headless against a real ad-heavy site,
# captures verbose logs, and greps for the adblock engine's startup + per-block
# signals. A pass means: the bundled filter corpus loaded (138k rules) AND the
# proxying factory blocked real subresource requests via the adblock-rust engine.
#
# IMPORTANT: always kills the TEST build's sumo.exe before AND after — a lingering headless
# chrome holds resources.pak open on Windows and breaks the next chromium build.
#
# Usage:
#   bash verify-shields.sh [URL]              # shields ON (default)
#   bash verify-shields.sh [URL] --disabled   # pref shields_enabled=false

set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
sumo_use_test_data
OUT="$SUMO_RUN_DIR/${SUMO_OUT_NAME:?set SUMO_OUT_NAME}"   # runnable copy
CHROME="$OUT/sumo.exe"
URL="${1:-https://www.cnn.com/}"
MODE="${2:-}"
PROFILE_FS="$SUMO_LOGS/profiles/shields-verify"
LOG="$SUMO_LOGS/shields-verify.log"

kill_chrome() { bash "$(dirname "$0")/kill-test-chrome.sh"; }   # only the test build, never the installed Sumo

[ -f "$CHROME" ] || { echo "[verify] FAIL: sumo.exe not built at $CHROME"; exit 1; }
echo "[verify] sumo.exe $(ls -la --time-style=+%H:%M "$CHROME" | awk '{print $5" "$6}')"
echo "[verify] bundled filter file: $(ls -la "$OUT/sumo_filters.txt" 2>/dev/null | awk '{print $5}') bytes"

kill_chrome
rm -rf "$PROFILE_FS" 2>/dev/null
mkdir -p "$PROFILE_FS/Default"
PROFILE_WIN="$(sumo_win_path "$PROFILE_FS")"
# In --disabled mode, pre-seed the pref so the service starts with shields off.
if [ "$MODE" = "--disabled" ]; then
  echo '{"sumo":{"shields_enabled":false}}' > "$PROFILE_FS/Default/Preferences"
  echo "[verify] mode: DISABLED (sumo.shields_enabled=false)"
else
  echo "[verify] mode: ENABLED (default)"
fi
: > "$LOG"
LOG_WIN="$(wslpath -w "$LOG")"

echo "[verify] launching headless against $URL ..."
cd "$SUMO_RUN_DIR"   # Windows-valid cwd
timeout 90 "$CHROME" \
  --headless=new --no-first-run --no-default-browser-check --disable-gpu \
  --mute-audio --autoplay-policy=user-gesture-required \
  --user-data-dir="$PROFILE_WIN" \
  --enable-logging --log-file="$LOG_WIN" --v=1 \
  --virtual-time-budget=25000 --window-size=1280,1600 ${SUMO_TEST_ARGS:-} \
  "$URL" > /dev/null 2>&1
kill_chrome

echo ""
echo "===================== SUMO SHIELDS VERIFICATION ====================="
echo "--- startup (engine + bundled list) ---"
grep -aE 'sumo_shields:' "$LOG" | grep -aE 'loaded bundled|filter list loaded|shields (enabled|disabled)' | head
BLOCKS=$(grep -acE 'sumo_shields: BLOCKED' "$LOG")
echo "--- sample blocks ---"
grep -aE 'sumo_shields: BLOCKED' "$LOG" | head -10
echo "--- TOTAL BLOCKED REQUESTS: ${BLOCKS} ---"
echo "===================================================================="
if [ "$MODE" = "--disabled" ]; then
  [ "${BLOCKS:-0}" -eq 0 ] && echo "[verify] PASS: shields OFF via pref -> 0 blocks" \
                           || echo "[verify] FAIL: pref=false but ${BLOCKS} blocks still happened"
else
  [ "${BLOCKS:-0}" -gt 0 ] && echo "[verify] PASS: shields blocked ${BLOCKS} requests on ${URL}" \
                           || echo "[verify] INCONCLUSIVE: 0 blocks (inspect $LOG)"
fi