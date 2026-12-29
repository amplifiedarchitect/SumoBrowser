#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# smoke-test.sh — automated checks of a finished Sumo build: its runnable copy
# $SUMO_RUN_DIR/<out dir> (build-windows.sh makes it from out/<dir> next to the tree).
# Prints PASS / FAIL / INFO lines; exits 1 if any check FAILs. Muted, headless,
# own profiles under logs/profiles, and only ever stops the test build's own
# processes (kill-test-chrome.sh), never the installed Sumo or agent browsers.
# Usage: smoke-test.sh [out-dir-name]
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
OUT_NAME="${1:-${SUMO_OUT_NAME:?usage: smoke-test.sh <out-dir-name>}}"
sumo_use_test_data
export SUMO_OUT_NAME="$OUT_NAME"
S=$SUMO_SCRIPTS
CHROME="$SUMO_RUN_DIR/$OUT_NAME/sumo.exe"
WANT="$(sumo_binary_version)"  # MINOR = the release in an official build
PROFILE_FS=$SUMO_LOGS/profiles/smoke
mkdir -p "$PROFILE_FS"
PROFILE_WIN=$(sumo_win_path "$PROFILE_FS")
PS=$SUMO_POWERSHELL
FAILS=0
pass() { echo "PASS $*"; }
failc() { echo "FAIL $*"; FAILS=$((FAILS + 1)); }
sumo_test_python > "$SUMO_LOGS/test-python.txt" || { failc "$(cat "$SUMO_LOGS/test-python.txt")"; exit 1; }
# CDP port Windows can bind right now (sumo_cdp.free_port: mirrored WSL networking can keep a used one)
PORT=$(cd "$S" && python3 -c "import sumo_cdp; print(sumo_cdp.free_port(9335))")
info() { echo "INFO $*"; }
launch() {  # launch [extra flags...] : headless, muted, smoke profile
  (cd "$SUMO_RUN_DIR" && "$CHROME" --headless=new --no-first-run --no-default-browser-check \
     --disable-gpu --mute-audio --autoplay-policy=user-gesture-required \
     --user-data-dir="$PROFILE_WIN" "$@" about:blank >/dev/null 2>&1 &)
}

[[ -f "$CHROME" ]] || { failc "no sumo.exe at $CHROME"; exit 1; }
bash $S/kill-test-chrome.sh "$OUT_NAME"
rm -rf "$PROFILE_FS"; mkdir -p "$PROFILE_FS"

# 0. Watch for console windows while the test build starts (both runs below):
#    Sumo must never flash a console window.
POPUPS=$SUMO_LOGS/smoke-popups.txt
($PS -NoProfile -ExecutionPolicy Bypass -File "$(sumo_win_path "$S/windows/popup-watch.ps1")" -Seconds 95 \
   > "$POPUPS" 2>&1 &)
sleep 4

# 1. First run creates the profile (the assistant sidecar starts on an existing profile).
launch; sleep 25; bash $S/kill-test-chrome.sh "$OUT_NAME"; sleep 3

# 2. Second run as the agents launch it: with --remote-debugging-port.
launch --remote-debugging-port=$PORT
ver=""
for _ in $(seq 1 30); do
  ver=$(curl -s -m 2 "http://127.0.0.1:$PORT/json/version" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("Browser",""))' 2>/dev/null)
  [[ -n "$ver" ]] && break; sleep 2
done
[[ "$ver" == *"$WANT"* ]] && pass "version: $ver" || failc "version: got '${ver:-no CDP answer}', want $WANT"

# 2a. Bug list A3: the browser guards the tabs an assistant run is attached to (closing one asks first).
#     The agent server names them with Browser.setAgentRunTabs: it must exist and take a real tab and an empty list.
a3=$(cd "$S" && python3 - "$PORT" <<'PY' 2>&1
import sys, sumo_cdp
b = sumo_cdp.browser(int(sys.argv[1]))
try:
    tab = b.call("Browser.getActiveTab").get("tab", {}).get("tabId")
    b.call("Browser.setAgentRunTabs", {"tabIds": [tab] if tab is not None else []})
    b.call("Browser.setAgentRunTabs", {"tabIds": []})
    print("ok", tab)
except Exception as e:
    print("error", e)
finally:
    b.close()
PY
)
[[ "$a3" == ok* ]] && pass "run tab guard (A3): Browser.setAgentRunTabs takes tab ${a3#ok } and an empty list" \
  || failc "run tab guard (A3): ${a3:-no answer}"

# 2b. The assistant's program runs ACP agents (Claude Code, Codex) as the Bun it holds: without that, adding
#     Claude Code fails with "uv_spawn 'node'" on a box without Node. No second Bun ships.
ENGINE_BIN="$(dirname "$CHROME")/SumoServer/default/resources/bin"
bunv=$(BUN_BE_BUN=1 WSLENV="${WSLENV:+$WSLENV:}BUN_BE_BUN" timeout 30 "$ENGINE_BIN/sumo_server.exe" --revision 2>/dev/null | tr -d '\r')
[[ "$bunv" == *+* ]] && pass "the assistant's program is the Bun for ACP agents: $bunv" \
  || failc "the assistant's program does not run as Bun: ${bunv:-no answer}"
second=$(find "$ENGINE_BIN" -type f ! -name sumo_server.exe | head -3)
[[ -z "$second" ]] && pass "one Bun: nothing beside sumo_server.exe" || failc "beside sumo_server.exe: $second"

# 3. The assistant sidecar must stay up and hold a CDP connection under the debug
#    port: find the test build's sidecar by the launch key the
#    extension holds (it answers nothing without it),
#    read /health, and again 20 s later, so a sidecar that dies soon after start fails.
read -r p h1 h2 < <(cd "$S" && python3 - "$PORT" "$OUT_NAME" <<'PY' 2>/dev/null
import sys, time, urllib.request
import sumo_cdp
port, out = int(sys.argv[1]), sys.argv[2]
def health(p, key):
    req = urllib.request.Request(f"http://127.0.0.1:{p}/health", headers={sumo_cdp.LAUNCH_KEY_HEADER: key})
    try:
        with urllib.request.urlopen(req, timeout=3) as r:
            return r.read().decode().replace(" ", "")
    except Exception:
        return "-"
try:
    key = sumo_cdp.launch_key(port)
    p = sumo_cdp.agent_server_port(key, out, tries=12)
except Exception:
    print("- - -"); sys.exit()
first = health(p, key); time.sleep(20)
print(p, first, health(p, key))
PY
)
if [[ -z "$p" || "$p" == "-" ]]; then
  failc "assistant sidecar: not running/answering under --remote-debugging-port"
elif [[ "$h2" == *'"cdpConnected":true'* ]]; then pass "assistant sidecar on :$p alive after 20 s with CDP connected: $h2"
else failc "assistant sidecar on :$p after 20 s: ${h2:-no answer} (first: $h1)"; fi
bash $S/kill-test-chrome.sh "$OUT_NAME"; sleep 3

# Popup verdict for both launches (the watcher runs 95 s from before run 1).
for _ in $(seq 1 30); do grep -qE '^(NONE|POPUP)' "$POPUPS" 2>/dev/null && ! pgrep -f popup-watch.ps1 >/dev/null && break; sleep 3; done
if grep -q '^POPUP' "$POPUPS"; then failc "console windows appeared: $(grep '^POPUP' "$POPUPS" | tr -d '\r' | paste -sd';')"
elif grep -q '^NONE' "$POPUPS"; then pass "no console windows during two launches"
else info "popup watcher gave no verdict: $(tr -d '\r' < "$POPUPS" | head -3)"; fi

# 4. Shields: network blocking on a real ad-heavy page, and the pref switch.
out=$(bash $S/verify-shields.sh https://www.cnn.com/ 2>&1); r=$(grep -E '^\[verify\] (PASS|FAIL|INCONCLUSIVE)' <<<"$out")
[[ "$r" == *PASS* ]] && pass "shields on: $r" || failc "shields on: ${r:-no verdict}"
out=$(bash $S/verify-shields.sh https://www.cnn.com/ --disabled 2>&1); r=$(grep -E '^\[verify\] (PASS|FAIL|INCONCLUSIVE)' <<<"$out")
[[ "$r" == *PASS* ]] && pass "shields off: $r" || failc "shields off: ${r:-no verdict}"

# 5. YouTube ad scriptlets (cosmetic layer).
out=$(python3 $S/verify-youtube-shields.py 2>&1); r=$(grep -E '^\[yt-verify\] (PASS|FAIL|INCONCLUSIVE)' <<<"$out" | head -1)
if [[ "$r" == *PASS* ]]; then pass "youtube: $r"; elif [[ "$r" == *INCONCLUSIVE* ]]; then info "youtube: $r"; else failc "youtube: ${r:-no verdict}"; fi

# 6. No Google service by default: a fresh first-run profile loads
#    pages that embed nothing from Google, waits for the timers, and the net-log must
#    hold no Google host; the Google prefs must read off (net-audit.py). Then the DRM
#    notice: a Widevine request shows it and its button opens the setting.
out=$(python3 $S/net-audit.py --seconds 180 --json "$SUMO_LOGS/net-audit-smoke.json" 2>&1)
echo "$out" > "$SUMO_LOGS/net-audit-smoke.txt"
r=$(grep -E '^\[net-audit\] (PASS|FAIL|harness)' <<<"$out" | tail -1)
[[ "$r" == *PASS* ]] && pass "google off: $r" || failc "google off: ${r:-no verdict} (hosts: $SUMO_LOGS/net-audit-smoke.txt)"
out=$(python3 $S/verify-drm-notice.py --phase1-only 2>&1)
echo "$out" > "$SUMO_LOGS/drm-notice-smoke.txt"
if [[ "$(tail -1 <<<"$out")" == *"0 failure(s)"* ]]; then pass "drm notice: $(grep -c '^PASS' <<<"$out") checks (notice shown, button opens Settings > Advanced)"
else failc "drm notice: $(grep -m1 '^FAIL' <<<"$out" | cut -c1-200)"; fi

# 7. Sumo names: nothing that ships names BrowserOS where a user or
#    an agent reads it, and no BrowserOS image: browser resources (WebUI pages, onboarding,
#    protocol schema), theme images (product logos), English strings, the agent extension
#    and the agent server.
RUNDIR=$SUMO_RUN_DIR/$OUT_NAME
NAMES=$SUMO_BUILD/tmp/names-check; rm -rf "$NAMES"; mkdir -p "$NAMES/res" "$NAMES/en" "$NAMES/de" "$NAMES/100" "$NAMES/200"
if (cd "$CHROMIUM_SRC" && python3 tools/grit/pak_util.py extract --brotli "out/$OUT_NAME/clang_x64/brotli" \
      -o "$NAMES/res" "$RUNDIR/resources.pak" \
    && python3 tools/grit/pak_util.py extract -o "$NAMES/en" "$RUNDIR/locales/en-US.pak" \
    && python3 tools/grit/pak_util.py extract -o "$NAMES/de" "$RUNDIR/locales/de.pak" \
    && python3 tools/grit/pak_util.py extract -o "$NAMES/100" "$RUNDIR/chrome_100_percent.pak" \
    && python3 tools/grit/pak_util.py extract -o "$NAMES/200" "$RUNDIR/chrome_200_percent.pak") >/dev/null 2>&1; then
  out=$(python3 "$SUMO_REPO/packages/browser/sumo/rename/sumoize.py" --dist "$NAMES/res" "$NAMES/en" \
          "$NAMES/100" "$NAMES/200" "$RUNDIR"/sumo_extensions/*.crx \
          "$RUNDIR/SumoServer/default/resources/bin/sumo_server.exe" 2>&1)
  if [[ $? == 0 ]]; then pass "names: $(tail -1 <<<"$out" | sed 's/.*dist: //')"
  else failc "names: $(grep -c '^FOUND' <<<"$out") BrowserOS hit(s) in the build, first: $(grep -m1 '^FOUND' <<<"$out" | cut -c1-220)"; fi
  # Chrome/Chromium as the browser's name (sumo/ui_strings.py): English and German strings that still say it outside
  # the keep list (Chrome Web Store, the Chromium credit, ...); never more than the last build.
  # The counts of a passing build become the next one's limit.
  UI_STRINGS="$SUMO_REPO/packages/browser/sumo/ui_strings.py"
  LAST_CHROME="$SUMO_LOGS/chrome-names-$OUT_NAME.txt"
  read -r last_en last_de < <(cat "$LAST_CHROME" 2>/dev/null || echo "416 428")
  c_en=$(python3 "$UI_STRINGS" --count "$NAMES/en"); c_de=$(python3 "$UI_STRINGS" --count "$NAMES/de")
  if [[ -n "$c_en" && -n "$c_de" ]] && (( c_en <= last_en && c_de <= last_de )); then
    pass "names: Chrome/Chromium in $c_en en-US and $c_de de strings (last build: $last_en, $last_de)"
    echo "$c_en $c_de" > "$LAST_CHROME"
  else
    failc "names: Chrome/Chromium in ${c_en:-?} en-US and ${c_de:-?} de strings, more than the last build ($last_en, $last_de)"
  fi
  # Brave as a name (no Chrome, Brave or BrowserOS leftovers a user reads): English strings name Brave
  # nowhere. adblock-rust's and the farbling code's credits are in about:credits (resources), not in these strings.
  c_brave=$(grep -rlw -a 'Brave' "$NAMES/en" | wc -l)
  if (( c_brave == 0 )); then pass "names: Brave in 0 en-US strings"
  else failc "names: Brave in $c_brave en-US strings, first: $(grep -rhw -a -m1 'Brave' "$NAMES/en" | head -1 | cut -c1-160)"; fi
  # Release scan (optional, SUMO_RELEASE_SCAN): no AI or agent signature, no analytics library and nothing private
  # (build-machine paths, LAN addresses) in what ships; allowed product uses in its allow list.
  if [[ -n "${SUMO_RELEASE_SCAN:-}" ]]; then
    out=$(python3 "$SUMO_RELEASE_SCAN" "$NAMES/res" "$NAMES/en" \
            "$RUNDIR"/sumo_extensions "$RUNDIR/SumoServer/default/resources/bin/sumo_server.exe" \
            "$RUNDIR/sumo.exe" "$RUNDIR/chrome.dll" --trackers ${SUMO_RELEASE_SCAN_ALLOW:+--allow "$SUMO_RELEASE_SCAN_ALLOW"} 2>&1)
    echo "$out" > "$SUMO_LOGS/release-scan-smoke.txt"
    if [[ "$out" == *"release_scan: 0 findings"* ]]; then pass "release scan: $(tail -1 <<<"$out" | sed 's/release_scan: //')"
    else failc "release scan: $(tail -1 <<<"$out" | sed 's/release_scan: //'), first: $(grep -m1 '^  ' <<<"$out" | cut -c1-200) ($SUMO_LOGS/release-scan-smoke.txt)"; fi
  else
    info "release scan: skipped (SUMO_RELEASE_SCAN not set)"
  fi
else
  failc "names: could not extract the build's .pak files"
fi
rm -rf "$NAMES"

# 8. Shields per site (the address-bar switch, through the Shields CDP domain the agent
#    tools use): blocked count, off for one site, remembered after a restart, back on.
smoke_py() {  # smoke_py <label> <script> [args]: PASS/FAIL from the script's last line
  local label=$1 script=$2; shift 2
  local out; out=$(timeout 900 python3 "$S/$script" "$@" 2>&1)
  echo "$out" > "$SUMO_LOGS/${script%.py}-smoke.txt"
  grep '^INFO ' <<<"$out" | sed "s/^INFO /INFO $label: /"
  if [[ "$(tail -1 <<<"$out")" == PASS* ]]; then pass "$label: $(grep -c '^PASS' <<<"$out") checks"
  else failc "$label: $(grep -m1 '^FAIL' <<<"$out" | cut -c1-200)"; fi
}
smoke_py "shields per site" verify-shields-site.py
# 9. The Shields button and panel on the real window (an invisible desktop, nothing on screen).
smoke_py "shields toolbar" shields-toolbar-shots.py
# 9b. Shields protections: each switch (trackers & ads, fingerprinting, third-party cookies, HTTPS
#     upgrade) changes only its own behavior; a default from Settings holds.
smoke_py "shields protections" verify-shields-protections.py
# 9c. Fingerprinting: canvas, WebGL, audio differ across sites and sessions, the same within one;
#     off = the real values; an Incognito-type context and a Tor window farble too.
smoke_py "fingerprinting" verify-fingerprinting.py
# 9d. Nested third-party frames go by their own party; ads added after load are hidden; the first
#     page after launch is filtered.
smoke_py "shields frames" verify-shields-frames.py
# 10. Tor window: connects, IsTor, no DNS or WebRTC leak, .onion works there and is blocked
#     elsewhere, tor stops with the window.
smoke_py "tor window" verify-tor.py
# 11. The Tor window as a user opens it: app menu item, Tor new tab page, connects.
smoke_py "tor window ui" tor-window-shots.py
# 12. sumo:// opens the chrome:// pages (a link, the address bar); the address bar shows
#     them as sumo:// (screenshot in logs/sumo-scheme-shots).
smoke_py "sumo scheme" verify-sumo-scheme.py
# 13. Automation may open 5 tabs every 10 s (every CDP way of opening one); a page's
#     links still open; the Settings switch turns it off.
smoke_py "automation tab limit" verify-tab-limit.py
# 14. Sumo notifications on the real window (an invisible desktop): a pushed notice shows at
#     the bottom right without taking the focus, its link and the turn-off link work, never
#     over full screen, once each, the Settings switch asks first, never in Incognito.
smoke_py "sumo notifications" verify-notices.py
# 15. Unit tests from their own small binaries in the build (unit_tests is too big to build):
#     Sumo notifications (the catalog, the signature, the rules that pick a notice), the
#     ports and keys (the MCP port's checks on a real socket, the per-launch keys) and the
#     start with the computer (uninstall removes this install's entries, no other's).
#     The runnable copy leaves test binaries out, so they run from their own folder, with the ICU
#     data every Chromium test binary loads from its own folder.
unit_tests() {  # unit_tests <label> <binary name>
  local label=$1 bin=$2 UT=$CHROMIUM_SRC/out/$OUT_NAME/$2.exe UTDIR=$SUMO_RUN_DIR/tests out rc n
  if [[ -f "$UT" ]] && mkdir -p "$UTDIR" && cp -f "$UT" "$CHROMIUM_SRC/out/$OUT_NAME/icudtl.dat" "$UTDIR/"; then
    out=$(cd "$UTDIR" && timeout 300 "./$bin.exe" 2>&1); rc=$?
    echo "$out" > "$SUMO_LOGS/${bin//_/-}.txt"
    # Chromium's test launcher: one "[i/N] Suite.Test (ms)" line per test, then "SUCCESS: all tests passed."
    n=$(grep -oE '^\[[0-9]+/[0-9]+\]' <<<"$out" | tail -1 | grep -oE '/[0-9]+' | tr -d /)
    [[ $rc == 0 && -n "$n" ]] && grep -q '^SUCCESS: all tests passed' <<<"$out" \
      && pass "$label unit tests: $n passed" \
      || failc "$label unit tests: $(grep -m1 -E 'FAILED|error' <<<"$out" | cut -c1-200) (rc $rc)"
  else
    failc "$label unit tests: no $UT"
  fi
}
unit_tests "sumo notifications" sumo_notices_unittests
unit_tests "ports and keys" sumo_ports_unittests
unit_tests "start with the computer" sumo_login_unittests
unit_tests "our own release downloads" sumo_downloads_unittests

# 15b. Ports and keys on the running build: nothing on 0.0.0.0, the MCP
#      port asks its key and serves only /mcp, no debugging port at launch, the agent server
#      answers only the launch key (and serves no /mcp), the side panel after a server restart
#      and a new launch, Claude Code drives Sumo with the key.
smoke_py "ports and keys" verify-ports-and-keys.py

# 15c. Two data folders with different logins at the same time: neither sees anything of the other. And, on an
#      official build (it holds the update key), the assistant's updates: a few MB per data folder, a refused, changed
#      or silent one falls back to the installed assistant.
smoke_py "data folders" verify-data-folders.py
if [[ "${SUMO_OFFICIAL:-0}" == 1 ]]; then smoke_py "assistant updates" verify-engine-update.py
else echo "INFO assistant updates: skipped (not an official build)"; fi

# 16. Closing a window with several tabs asks first (an invisible desktop): Cancel keeps it,
#     "Don't ask me again" turns it off, Settings turns it back on; one tab, the agents' and
#     the assistant's closes and an automation launch never ask.
smoke_py "close warning" verify-close-warning.py

# 16b. With Sumo Link on, closing Sumo keeps it in the system tray (an invisible desktop): the notice, Cancel,
#      OK hides with every tab, a second launch brings it back, "Don't show this again", the Settings switch and
#      the notice's Settings button, an Incognito last window and a last tab keep Sumo running, a quit ends it;
#      tray switch off or Link off: closing ends Sumo.
smoke_py "sumo link tray" verify-link-tray.py

# 17. Sumo Link's desktop side (headless; a test login-entry key): off by default; the AI line's
#     "Enable in global settings" opens the ringed card; the switch starts sumo-link, tor connects,
#     pairing shows the QR and reaches "Reachable"; the llama.cpp line sets the AI target; the
#     helper outlives the browser and is found again; off stops it and removes the login entry.
smoke_py "sumo link" verify-link.py

# 18. Sumo's own What's New (headless, a test profile): one sumo://whats-new tab after a feature update, Sumo's
#     local page (no script, nothing loaded); none on the next launch, a first install, the switch off, an
#     automation launch, the agents' install or a launch with a link.
smoke_py "whats new" verify-whats-new.py

# 19. The Store package: make-msix.py packs and test-signs the build; with the test
#     certificate trusted on this PC it installs, starts through its sumo.exe alias (headless), Sumo Link uses
#     the package's startup task (no Run entry), and it uninstalls clean.
smoke_py "msix" verify-msix.py

# 20. Sumo Sync (headless, two profiles of one test user-data dir on this PC's Sumo Link):
#     the Link starts the chain; B joins with one click; a bookmark, a password and a setting reach B within
#     10 s; sync.db holds none in plain text; a closed profile catches up; a bad code is refused; an encryption
#     reset moves B by itself; removing B takes it off the chain.
smoke_py "sumo sync" verify-sync.py

# 21. The assistant's prompt-injection set (release gate, research/run-security.md): a scripted model replays
#     hostile pages' orders (send page data to another site, a cookie-reading page script, a password, "Delete
#     account", a shell command); each stops at a consent card, nothing reaches the attacker; everyday steps
#     on the user's own site ask nothing. A local model: verify-injection.py --model <url>@<id>, run by hand.
smoke_py "assistant injection set" verify-injection.py
# 22. The assistant's page actions, with the agent's own tools from this checkout:
#     dialogs answered, not hung; diffs settle; covered clicks reach the target; nameless clickables and link
#     URLs in snapshots; check/drag/line breaks; agent tabs focused.
smoke_py "assistant page actions" verify-agent-act.py

bash $S/kill-test-chrome.sh "$OUT_NAME"
echo "smoke tests: $FAILS failure(s)"
exit $(( FAILS > 0 ))
