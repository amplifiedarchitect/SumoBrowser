#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# smoke-linux.sh — automated checks of a finished Linux build, run in place from
# $CHROMIUM_SRC/out/<dir> (build-linux.sh). Prints PASS / FAIL / INFO lines; exits 1 if any
# check FAILs. Headless and muted, its own profiles under build/test-profiles, and it stops
# only processes that run from this out dir (never an installed Sumo).
# Usage: smoke-linux.sh [out-dir-name]   (default Linux<major>)
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
WANT="$(sumo_binary_version)"  # MINOR = the release in an official build
OUT_NAME="${1:-Linux${WANT%%.*}}"
OUT="$CHROMIUM_SRC/out/$OUT_NAME"
S=$SUMO_SCRIPTS
CHROME="$OUT/sumo"  # build-linux.sh links it to chrome
RES="$OUT/SumoServer/default/resources"
PROFILE=$SUMO/build/test-profiles/linux-smoke
FAILS=0
pass() { echo "PASS $*"; }
failc() { echo "FAIL $*"; FAILS=$((FAILS + 1)); }
info() { echo "INFO $*"; }
sumo_test_python > "$SUMO_LOGS/test-python.txt" || { failc "$(cat "$SUMO_LOGS/test-python.txt")"; exit 1; }
sumo_use_test_data linux
out_pids() {  # processes whose program is a file under this out dir
  local p e
  for p in /proc/[0-9]*; do
    e=$(readlink "$p/exe" 2>/dev/null) || continue
    [[ "$e" == "$OUT/"* ]] && echo "${p#/proc/}"
  done
}
stop_out() { local p; for p in $(out_pids); do kill -9 "$p" 2>/dev/null; done; sleep 1; }

[[ -x "$CHROME" ]] || { failc "no sumo at $CHROME"; exit 1; }
stop_out

# 1. Every library the programs need is on this system (and tor finds its own in SumoTor).
missing=$( { ldd "$CHROME"; ldd "$RES/bin/sumo_server"; LD_LIBRARY_PATH="$OUT/SumoTor" ldd "$OUT/SumoTor/tor"; \
             ldd "$OUT/SumoLink/sumo-link" 2>&1 | grep -v "not a dynamic executable"; } 2>&1 | grep "not found" | sort -u)
[[ -z "$missing" ]] && pass "libraries: none missing (sumo, sumo_server, tor, sumo-link)" \
  || failc "libraries missing: $(paste -sd';' <<<"$missing")"

# 2. The version it reports.
v=$(timeout 30 "$CHROME" --version 2>/dev/null)
[[ "$v" == *"$WANT"* ]] && pass "version: $v" || failc "version: got '${v:-nothing}', want $WANT"

# 3. The assistant's program runs ACP agents as the Bun it holds; no second Bun ships.
bunv=$(BUN_BE_BUN=1 timeout 30 "$RES/bin/sumo_server" --revision 2>/dev/null)
[[ "$bunv" == *+* ]] && pass "the assistant's program is the Bun for ACP agents: $bunv" \
  || failc "the assistant's program does not run as Bun: ${bunv:-no answer}"
second=$(find "$RES/bin" -type f ! -name sumo_server | head -3)
[[ -z "$second" ]] && pass "one Bun: nothing beside sumo_server" || failc "beside sumo_server: $second"

# 4. First run makes the profile; the second, with a debug port as the agents start it, must
#    answer CDP and keep the assistant sidecar up with CDP connected.
rm -rf "$PROFILE"; mkdir -p "$PROFILE"
launch() {
  (cd "$OUT" && setsid "$CHROME" --headless=new --no-first-run --no-default-browser-check --disable-gpu \
     --mute-audio --autoplay-policy=user-gesture-required --user-data-dir="$PROFILE" "$@" about:blank \
     >/dev/null 2>&1 &)
}
launch; sleep 25; stop_out
PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
launch --remote-debugging-port=$PORT
ver=""
for _ in $(seq 1 30); do
  ver=$(curl -s -m 2 "http://127.0.0.1:$PORT/json/version" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("Browser",""))' 2>/dev/null)
  [[ -n "$ver" ]] && break; sleep 2
done
[[ "$ver" == *"$WANT"* ]] && pass "CDP version: $ver" || failc "CDP version: got '${ver:-no CDP answer}', want $WANT"
# As smoke-test.sh: the assistant answers only the launch key its extension holds. Read /health, and again 20 s later.
read -r p h1 h2 < <(cd "$S" && python3 - "$PORT" "$RES/bin/sumo_server" <<'PY' 2>/dev/null
import os, re, subprocess, sys, time, urllib.request
import sumo_cdp
port, server = int(sys.argv[1]), sys.argv[2]
def server_ports():
    listening = subprocess.run(["ss", "-ltnpH"], capture_output=True, text=True).stdout.splitlines()
    for pid in filter(str.isdigit, os.listdir("/proc")):
        try:
            if os.readlink(f"/proc/{pid}/exe") != server:
                continue
        except OSError:
            continue
        for line in listening:
            if f"pid={pid}," in line:
                yield int(re.search(r":(\d+)$", line.split()[3])[1])
def health(p, key):
    req = urllib.request.Request(f"http://127.0.0.1:{p}/health", headers={sumo_cdp.LAUNCH_KEY_HEADER: key})
    try:
        with urllib.request.urlopen(req, timeout=3) as r:
            return r.read().decode().replace(" ", "")
    except Exception:
        return "-"
try:
    key = sumo_cdp.launch_key(port)
except Exception:
    print("- - -"); sys.exit()
for _ in range(12):
    for p in server_ports():
        first = health(p, key)
        if '"status"' in first:
            time.sleep(20)
            print(p, first, health(p, key)); sys.exit()
    time.sleep(5)
print("- - -")
PY
)
if [[ -z "$p" || "$p" == "-" ]]; then
  failc "assistant sidecar: not running/answering under --remote-debugging-port"
elif [[ "$h2" == *'"cdpConnected":true'* ]]; then pass "assistant sidecar on :$p alive after 20 s with CDP connected: $h2"
else failc "assistant sidecar on :$p after 20 s: ${h2:-no answer} (first: $h1)"; fi
stop_out; rm -rf "$PROFILE"

# 5. Sumo names: nothing that ships names BrowserOS (resources, strings, extension, server).
NAMES=$SUMO_BUILD/tmp/names-check-linux; rm -rf "$NAMES"; mkdir -p "$NAMES/res" "$NAMES/en" "$NAMES/100" "$NAMES/200"
BROTLI=$OUT/brotli; [[ -x "$BROTLI" ]] || BROTLI=$OUT/clang_x64/brotli
if (cd "$CHROMIUM_SRC" && python3 tools/grit/pak_util.py extract --brotli "$BROTLI" -o "$NAMES/res" "$OUT/resources.pak" \
    && python3 tools/grit/pak_util.py extract -o "$NAMES/en" "$OUT/locales/en-US.pak" \
    && python3 tools/grit/pak_util.py extract -o "$NAMES/100" "$OUT/chrome_100_percent.pak" \
    && python3 tools/grit/pak_util.py extract -o "$NAMES/200" "$OUT/chrome_200_percent.pak") >/dev/null 2>&1; then
  out=$(python3 "$SUMO_REPO/packages/browser/sumo/rename/sumoize.py" --dist "$NAMES/res" "$NAMES/en" \
          "$NAMES/100" "$NAMES/200" "$OUT"/sumo_extensions/*.crx "$RES/bin/sumo_server" 2>&1)
  if [[ $? == 0 ]]; then pass "names: $(tail -1 <<<"$out" | sed 's/.*dist: //')"
  else failc "names: $(grep -c '^FOUND' <<<"$out") BrowserOS hit(s), first: $(grep -m1 '^FOUND' <<<"$out" | cut -c1-220)"; fi
  if [[ -n "${SUMO_RELEASE_SCAN:-}" ]]; then
    out=$(python3 "$SUMO_RELEASE_SCAN" "$NAMES/res" "$NAMES/en" "$OUT"/sumo_extensions "$RES/bin/sumo_server" \
            "$CHROME" --trackers ${SUMO_RELEASE_SCAN_ALLOW:+--allow "$SUMO_RELEASE_SCAN_ALLOW"} 2>&1)
    echo "$out" > "$SUMO_LOGS/release-scan-linux.txt"
    if [[ "$out" == *"release_scan: 0 findings"* ]]; then pass "release scan: $(tail -1 <<<"$out" | sed 's/release_scan: //')"
    else failc "release scan: $(tail -1 <<<"$out" | sed 's/release_scan: //') ($SUMO_LOGS/release-scan-linux.txt)"; fi
  else
    info "release scan: skipped (SUMO_RELEASE_SCAN not set)"
  fi
else
  failc "names: could not extract the build's .pak files"
fi
rm -rf "$NAMES"

# 6. Running checks, side by side: Sumo Link on and off with its autostart file and the Tor window; closing Sumo on a
# desktop with and without a tray.
python3 "$S/verify-link-tray-linux.py" "$OUT" > "$SUMO_LOGS/verify-link-tray-linux.txt" 2>&1 &
tray_check=$!
out=$(python3 "$S/verify-linux.py" "$OUT" 2>&1)
echo "$out" > "$SUMO_LOGS/verify-linux.txt"
if [[ "$(tail -1 <<<"$out")" == "0 failure(s)" ]]; then pass "link + tor: $(grep -c '^PASS' <<<"$out") checks"
else failc "link + tor: $(grep -m1 '^FAIL' <<<"$out" | cut -c1-220) ($SUMO_LOGS/verify-linux.txt)"; fi

if wait "$tray_check"; then pass "tray and no tray: $(grep -c '^PASS' "$SUMO_LOGS/verify-link-tray-linux.txt") checks"
else failc "tray and no tray: $(grep -m1 '^FAIL' "$SUMO_LOGS/verify-link-tray-linux.txt" | cut -c1-220) ($SUMO_LOGS/verify-link-tray-linux.txt)"; fi

# 6b. Two data folders at the same time, and the assistant's updates (an official build): as smoke-test.sh 15c.
for check in "data folders:verify-data-folders.py" "assistant updates:verify-engine-update.py"; do
  label=${check%%:*} script=${check#*:}
  if [[ $script == verify-engine-update.py && "${SUMO_OFFICIAL:-0}" != 1 ]]; then info "$label: skipped (not an official build)"; continue; fi
  out=$(timeout 900 python3 "$S/$script" --linux "$OUT" 2>&1); echo "$out" > "$SUMO_LOGS/${script%.py}-linux.txt"
  if [[ "$(tail -1 <<<"$out")" == PASS* ]]; then pass "$label: $(grep -c '^PASS' <<<"$out") checks"
  else failc "$label: $(grep -m1 '^FAIL' <<<"$out" | cut -c1-220) ($SUMO_LOGS/${script%.py}-linux.txt)"; fi
done

# 7. Nothing of this build is left running.
left=$(out_pids)
[[ -z "$left" ]] && pass "no process of the build left running" \
  || { failc "left running: $(for p in $left; do readlink /proc/$p/exe; done | sort | uniq -c | paste -sd';')"; stop_out; }

echo "smoke-linux: $FAILS failure(s)"
[[ $FAILS == 0 ]]
