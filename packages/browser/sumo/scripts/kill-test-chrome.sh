#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# kill-test-chrome.sh — stop only sumo.exe / sumo_server.exe / sumo-link.exe running from a test
# build's runnable copy $SUMO_RUN_DIR/<out dir> (default $SUMO_OUT_NAME), never an installed
# Sumo or any other browser.
# Usage: bash kill-test-chrome.sh [out-dir-name]
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
OUT_NAME="${1:-${SUMO_OUT_NAME:?usage: kill-test-chrome.sh <out-dir-name>}}"
"$SUMO_POWERSHELL" -NoProfile -Command \
  "Get-CimInstance Win32_Process -Filter \"Name='sumo.exe' OR Name='sumo_server.exe' OR Name='sumo-link.exe'\" | Where-Object { \$_.ExecutablePath -like '${SUMO_RUN_DIR_WIN}\\${OUT_NAME}\\*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue }" \
  >/dev/null 2>&1 || true
