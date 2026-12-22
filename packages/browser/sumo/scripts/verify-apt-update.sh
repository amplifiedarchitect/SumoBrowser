#!/usr/bin/env bash
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
# verify-apt-update.sh — does an installed Sumo .deb update through apt to a newer one? Real apt and dpkg, in a small
# Ubuntu system unpacked under $SUMO_BUILD/tmp and entered without root (unshare); nothing of this computer changes.
# The repository is made by publish_update.py apt, as for a release, and served on 127.0.0.1 with the site's redirect
# from pool/<tag>/ to the release's files. The libraries Sumo depends on are one stand-in package there: this checks
# the update, smoke-linux.sh checks the libraries.
#
# Usage: verify-apt-update.sh <old.deb> <new.deb> <ubuntu-base-*-amd64.tar.gz>   (PASS/FAIL lines, exit 1 on a FAIL)
#        SUMO_APT_GNUPGHOME   the apt signing key (default $SUMO/sigs/sumo-apt-gnupg)
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/sumo-paths.sh"
OLD=$(realpath "${1:?old .deb}"); NEW=$(realpath "${2:?new .deb}"); BASE=$(realpath "${3:?ubuntu-base tarball}")
KEYHOME=${SUMO_APT_GNUPGHOME:-$SUMO/sigs/sumo-apt-gnupg}
W=$SUMO_BUILD/tmp/apt-check; ROOT=$W/root
FAILS=0; SERVER=""
check() { if [[ "$2" == 0 ]]; then echo "PASS $1"; else echo "FAIL $1${3:+: $3}"; FAILS=$((FAILS + 1)); fi; }
cleanup() { [[ -z $SERVER ]] || kill "$SERVER" 2>/dev/null; chmod -R u+rwX "$W" 2>/dev/null; rm -rf "$W"; }
trap cleanup EXIT
cleanup; mkdir -p "$ROOT" "$W/site" "$W/assets"
v_old=$(dpkg-deb -f "$OLD" Version); v_new=$(dpkg-deb -f "$NEW" Version)
dpkg --compare-versions "$v_new" gt "$v_old"; check "apt orders $v_new after $v_old" $?

# --- the repository, as a release publishes it -----------------------------------------------
TAG=v0-apt-check
PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
(cd "$SUMO_REPO/packages/browser" && uv run --offline python sumo/scripts/release/publish_update.py apt \
  --gnupghome "$KEYHOME" --site "$W/site" --assets "$W/assets" --assets-url "http://127.0.0.1:$PORT/files/$TAG/" \
  --deb "$NEW") > "$W/publish.log" 2>&1; rc=$?
check "publish_update.py makes the signed repository" $rc "$(tail -1 "$W/publish.log")"
(( rc == 0 )) || exit 1
python3 - "$W" "$PORT" "$TAG" <<'PY' &
import functools, http.server, sys
work, port, tag = sys.argv[1], int(sys.argv[2]), sys.argv[3]
class Site(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        pool = f"/site/linux/apt/pool/{tag}/"
        if self.path.startswith(pool):  # the site's redirect to the release's files (site/caddy)
            self.send_response(302)
            self.send_header("Location", f"/files/{tag}/" + self.path[len(pool):])
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.path = self.path.replace(f"/files/{tag}/", "/assets/", 1)
        super().do_GET()
    def log_message(self, *a):
        pass
http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Site, directory=work)).serve_forever()
PY
SERVER=$!

# --- a small Ubuntu with the old Sumo ----------------------------------------------------------
tar -xzf "$BASE" -C "$ROOT" --no-same-owner
in_root() {
  unshare --map-root-user --mount --pid --fork bash -c '
    mount --rbind /dev "$1/dev" && mount -t proc proc "$1/proc" && shift 1 && cd / || exit 9
    exec chroot "$0" /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/root LC_ALL=C DEBIAN_FRONTEND=noninteractive "$@"
  ' "$ROOT" "$ROOT" "$@"
}
echo 'APT::Sandbox::User "root";' > "$ROOT/etc/apt/apt.conf.d/99check"   # one user is mapped here, no _apt
rm -f "$ROOT"/etc/apt/sources.list "$ROOT"/etc/apt/sources.list.d/*
libs=$(printf '%s, %s' "$(dpkg-deb -f "$OLD" Depends)" "$(dpkg-deb -f "$NEW" Depends)" | sed 's/([^)]*)//g' \
  | tr ',' '\n' | sed 's/|.*//; s/ //g' | grep -v '^libc6$' | sort -u | sed 's/$/ (= 999)/' | paste -sd, | sed 's/,/, /g')
mkdir -p "$W/libs/DEBIAN"
printf 'Package: sumo-check-libs\nVersion: 1\nArchitecture: all\nMaintainer: check\nProvides: %s\nDescription: stand-in\n' \
  "$libs" > "$W/libs/DEBIAN/control"
dpkg-deb --root-owner-group -b "$W/libs" "$ROOT/libs.deb" >/dev/null
cp "$OLD" "$ROOT/old.deb"
in_root sh -c 'dpkg -i /libs.deb && dpkg -i /old.deb' > "$W/install.log" 2>&1
[[ "$(in_root dpkg-query -W -f '${Version} ${Status}' sumo)" == "$v_old install ok installed" ]]
check "$v_old installs" $? "$(tail -2 "$W/install.log" | paste -sd' ')"

# --- the update --------------------------------------------------------------------------------
KEYRING=/usr/share/keyrings/sumo-check.gpg
cp "$W/site/linux/sumo-archive-keyring.gpg" "$ROOT$KEYRING"
sed "s#^URIs: .*#URIs: http://127.0.0.1:$PORT/site/linux/apt#; s#^Signed-By: .*#Signed-By: $KEYRING#" \
  "$W/site/linux/sumo.sources" > "$ROOT/etc/apt/sources.list.d/sumo-check.sources"
in_root apt-get update > "$W/update.log" 2>&1 && ! grep -qE '^(W|E|Err)' "$W/update.log"
check "apt-get update accepts the repository and its signature" $? "$(grep -m1 -E '^(W|E|Err)' "$W/update.log")"
in_root apt-get -y upgrade > "$W/upgrade.log" 2>&1; rc=$?
[[ $rc == 0 && "$(in_root dpkg-query -W -f '${Version} ${Status}' sumo)" == "$v_new install ok installed" ]]
check "apt-get upgrade takes $v_old to $v_new" $? "$(tail -2 "$W/upgrade.log" | paste -sd' ')"
bad=$(in_root dpkg --verify sumo 2>&1); [[ -z "$bad" ]]; check "every installed file is the new package's" $? "$bad"
stale=$(comm -23 <(dpkg-deb --fsys-tarfile "$OLD" | tar t | grep -v '/$' | sort) \
                 <(dpkg-deb --fsys-tarfile "$NEW" | tar t | grep -v '/$' | sort) \
        | while read -r f; do [[ -e "$ROOT/$f" ]] && echo "$f"; done | head -3 | paste -sd' ')
[[ -z "$stale" ]]; check "nothing of the old package is left" $? "$stale"
mode=$(stat -c %a "$ROOT/usr/lib/sumo/chrome_sandbox" 2>/dev/null); [[ "$mode" == 4755 ]]
check "the sandbox helper keeps its mode" $? "$mode"
if [[ -f "$ROOT/etc/apt/sources.list.d/sumo.sources" ]]; then
  cmp -s "$ROOT/etc/apt/sources.list.d/sumo.sources" "$W/site/linux/sumo.sources" \
    && cmp -s "$ROOT/usr/share/keyrings/sumo-archive-keyring.gpg" "$W/site/linux/sumo-archive-keyring.gpg"
  check "the package carries the site's own repository and key, for the next update" $?
else
  check "the package carries the site's own repository and key, for the next update" 1 "no sumo.sources (not an official build)"
fi

# --- a repository someone changed is refused -----------------------------------------------------
P=$W/site/linux/apt/dists/stable/main/binary-amd64
sed -i 's/^Description: Sumo/Description: Changed/' "$P/Packages"; gzip -9nkf "$P/Packages"
rm -rf "$ROOT"/var/lib/apt/lists/*
in_root apt-get update > "$W/tampered.log" 2>&1; rc=$?
[[ $rc != 0 ]] && grep -qiE 'hash sum mismatch|unexpected size' "$W/tampered.log"
check "apt refuses a changed package list" $? "$(tail -1 "$W/tampered.log")"

in_root apt-get -y purge sumo > "$W/purge.log" 2>&1; rc=$?
[[ $rc == 0 && ! -e "$ROOT/usr/lib/sumo" && ! -e "$ROOT/usr/bin/sumo" && ! -e "$ROOT/etc/apt/sources.list.d/sumo.sources" ]]
check "removing Sumo leaves none of its files" $? "$(tail -1 "$W/purge.log")"
echo "verify-apt-update: $FAILS failure(s)"
(( FAILS == 0 ))
