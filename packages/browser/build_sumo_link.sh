#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# build_sumo_link.sh — Sumo Link's helper (packages/link, Go) for Windows x64 and Linux x64, built here (and
# for macOS: SUMO_LINK_TARGETS="macos-x64 macos-arm64"). Pure Go (no cgo), -trimpath so no build-machine path
# ends up in the binary.
#   sumo-link.exe -> resources/binaries/sumo_link/windows-x64/  (git-ignored; prep copies the target OS's
#   sumo-link     -> resources/binaries/sumo_link/linux-x64/     folder to chrome/browser/sumo_link/bin, the
#                    build puts it in <out>/SumoLink/ next to sumo.exe / sumo)
#   --test        also: go vet + go test ./..., and linktest.exe (the phone stand-in, never shipped) in
#                 $SUMO_RUN_DIR/link-test/
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
source "$HERE/sumo/scripts/sumo-paths.sh" >/dev/null
LINK="$HERE/../link"
export PATH="$SUMO_GO/bin:$PATH" GOPATH="$SUMO_BUILD/tools/gopath" GOCACHE="$SUMO_BUILD/tools/gocache" \
       GOTOOLCHAIN=local CGO_ENABLED=0
VERSION="$(tr -d '[:space:]' < "$LINK/VERSION")"
FLAGS=(-trimpath -buildvcs=false)
cd "$LINK"
if [[ "${1:-}" == --test ]]; then
  echo "[link] go vet + go test"
  go vet ./...
  go test ./...
fi
# The notices of everything compiled into the helper ship next to it: Go's own (the runtime and standard
# library), go-sync (MPL-2.0; its source is packages/link/third_party/gosync), and every module the build
# links, each with its LICENSE as published.
notices() {  # notices <goos> <binary name>
  echo "$2 is part of Sumo (AGPL-3.0-or-later). It contains the software below; each keeps its own license."
  printf '\n==== Go %s (runtime and standard library) ====\n\n' "$(go env GOVERSION)"
  cat "$SUMO_GO/LICENSE"
  printf '\n==== go-sync (Brave Software), changed for Sumo; source: packages/link/third_party/gosync ====\n\n'
  cat "$LINK/third_party/gosync/LICENSE"
  GOOS=$1 GOARCH=amd64 go list -deps -f '{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}} {{.Dir}}{{end}}{{end}}' \
    ./cmd/sumo-link | sort -u | while read -r path ver dir; do
    mapfile -t files < <(find "$dir" -maxdepth 1 \( -iname 'LICENSE*' -o -iname 'COPYING*' \
      -o -iname 'NOTICE*' -o -iname 'PATENTS*' \) | sort)
    [[ ${#files[@]} -gt 0 ]] || { echo "[link] no license file in $path $ver" >&2; exit 1; }
    for f in "${files[@]}"; do
      printf '\n==== %s %s: %s ====\n\n' "$path" "$ver" "$(basename "$f")"
      cat "$f"
    done
  done
}
for target in ${SUMO_LINK_TARGETS:-windows-x64 linux-x64}; do
  case $target in
    windows-x64) goos=windows goarch=amd64 ;;
    linux-x64)   goos=linux   goarch=amd64 ;;
    macos-x64)   goos=darwin  goarch=amd64 ;;
    macos-arm64) goos=darwin  goarch=arm64 ;;
    *) echo "[link] unknown target $target" >&2; exit 2 ;;
  esac
  DEST="$HERE/resources/binaries/sumo_link/$target"
  mkdir -p "$DEST"
  if [[ $goos == windows ]]; then
    bin=sumo-link.exe
    echo "[link] $bin $VERSION (windows/amd64, no console window)"
    GOOS=windows GOARCH=amd64 go build "${FLAGS[@]}" -ldflags "-s -w -H windowsgui -X main.version=$VERSION" \
      -o "$DEST/$bin" ./cmd/sumo-link
  else
    bin=sumo-link
    echo "[link] $bin $VERSION ($goos/$goarch)"
    GOOS=$goos GOARCH=$goarch go build "${FLAGS[@]}" -ldflags "-s -w -X main.version=$VERSION" \
      -o "$DEST/$bin" ./cmd/sumo-link
  fi
  printf '%s\n' "$VERSION" > "$DEST/SUMO_LINK_VERSION"
  notices "$goos" "$bin" > "$DEST/THIRD_PARTY_LICENSES.txt"
  ls -la "$DEST"
done
if [[ "${1:-}" == --test ]]; then
  mkdir -p "$SUMO_RUN_DIR/link-test"
  GOOS=windows GOARCH=amd64 go build "${FLAGS[@]}" -o "$SUMO_RUN_DIR/link-test/linktest.exe" ./cmd/linktest
  echo "[link] linktest.exe -> $SUMO_RUN_DIR/link-test/"
fi
