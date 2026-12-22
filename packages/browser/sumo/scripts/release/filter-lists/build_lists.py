#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""build_lists.py: Sumo Shields' three list files, rebuilt from their official sources.

  python3 build_lists.py --out DIR        writes sumo_filters.txt, sumo_scriptlets.txt, sumo_resources.json, sources.json

  sumo_filters.txt     EasyList + EasyPrivacy (easylist.to)
  sumo_scriptlets.txt  the lists of Brave's default ad and privacy components: the entries CATALOG_ENTRIES of
                       brave/adblock-resources filter_lists/list_catalog.json (uBlock Origin's lists, EasyList,
                       EasyPrivacy, Brave's own), each through the packager's preprocessing
  sumo_resources.json  the code those lists' ##+js(...) rules and redirects name: uBlock Origin's, at the commit
                       brave/brave-core-crx-packager pins, plus Brave's own (adblock-resources dist/resources.json)

This is what brave-core-crx-packager (lib/adBlockRustUtils.js, scripts/generateAdBlockRustDataFiles.js) puts in the
components Brave's browsers download. The catalog is read each time, so a list Brave adds (uBlock's next year) comes
in by itself. Nothing downloaded runs here except uBlock's two ES modules, which ubo_resources.mjs imports in a node
with no network, no environment and no file outside their folder.

Any source that is missing, not a list, or (EasyList) older than MAX_AGE_DAYS stops the run with nothing written.
"""
import argparse
import datetime as dt
import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
CATALOG = "https://raw.githubusercontent.com/brave/adblock-resources/master/filter_lists/list_catalog.json"
BRAVE_RESOURCES = "https://raw.githubusercontent.com/brave/adblock-resources/master/dist/resources.json"
UBLOCK_PIN = "https://api.github.com/repos/brave/brave-core-crx-packager/contents/submodules/uBlock?ref=master"
UBLOCK_TARBALL = "https://codeload.github.com/brave/uBlock/tar.gz/{sha}"
EASYLIST = "https://easylist.to/easylist/easylist.txt"
EASYPRIVACY = "https://easylist.to/easylist/easyprivacy.txt"
# "Brave Default Adblock Filters" and "Brave Default Privacy Filters", by the catalog's ids (titles can change).
CATALOG_ENTRIES = ("default", "4D715457-307C-4383-8873-73A2FD263F71")
# Where a list may come from. The catalog is someone else's file: a new host in it is a decision, not an update.
HOSTS = {"raw.githubusercontent.com", "easylist.to", "malware-filter.gitlab.io", "api.github.com", "codeload.github.com"}
MAX_BYTES = 32 * 1024 * 1024          # the browser refuses a larger list (sumo_filter_updater.cc kMaxListSize)
MAX_AGE_DAYS = 4                      # EasyList's own "Expires"

# brave-core-crx-packager's IF_CONDITIONS: what is true of the browser the lists are for. A condition not here
# keeps both branches, as Brave does.
CONDITIONS = {
    "ext_ublock": True, "ext_devbuild": False, "env_devbuild": False, "env_chromium": True, "env_edge": False,
    "env_firefox": False, "env_legacy": False, "env_safari": False, "cap_html_filtering": False,
    "cap_user_stylesheet": True, "false": False, "ext_abp": False, "adguard": False, "adguard_app_android": False,
    "adguard_app_ios": False, "adguard_app_mac": False, "adguard_app_windows": False, "adguard_ext_android_cb": False,
    "adguard_ext_chromium": True, "adguard_ext_edge": False, "adguard_ext_firefox": False, "adguard_ext_opera": True,
    "adguard_ext_safari": False,
}


class SourceError(Exception):
    """A source that can't be used today: nothing is written."""


class _SameHosts(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def check_url(url):
    u = urllib.parse.urlsplit(url)
    if u.scheme != "https" or u.hostname not in HOSTS:
        raise SourceError(f"{url}: not an https address of a known list host ({', '.join(sorted(HOSTS))})")


def fetch(url, tries=4):
    check_url(url)
    opener = urllib.request.build_opener(_SameHosts)
    for n in range(tries):
        try:
            with opener.open(urllib.request.Request(url, headers={"User-Agent": "filter-list-builder"}), timeout=60) as r:
                data = r.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise SourceError(f"{url}: larger than {MAX_BYTES} bytes")
            return data
        except OSError as e:                      # URLError, HTTPError and timeouts are OSErrors
            if n == tries - 1:
                raise SourceError(f"{url}: {e}") from e
            time.sleep(5 * 3 ** n)


def fetch_list(url):
    text = fetch(url).decode("utf-8").replace("\r\n", "\n")
    if not re.match(r"\s*(!|\[Adblock)", text):
        raise SourceError(f"{url}: does not start like a filter list")
    return text


def preprocess(text, name):
    """The packager's preprocess(): keeps the branches of !#if / !#else / !#endif that are true of Sumo."""
    normal, keep, drop, whatever = range(4)
    stack, out = [], []
    for raw in text.split("\n"):
        line = raw.strip()
        state = stack[-1] if stack else normal
        m = re.match(r"^!#if (!?)(.*)$", line)
        if m:
            value = CONDITIONS.get(m[2])
            if state == drop:
                stack.append(drop)
            elif value is None:
                stack.append(whatever)
            else:
                stack.append(keep if value != (m[1] == "!") else drop)
        elif line in ("!#else", "!#endif"):
            if not stack:
                raise SourceError(f"{name}: {line} without an !#if")
            last = stack.pop()
            # A branch inside a dropped one stays dropped, whatever its own !#else says.
            outer_dropped = bool(stack) and stack[-1] == drop
            if line == "!#else":
                stack.append(drop if outer_dropped else {keep: drop, drop: keep}.get(last, last))
        elif state != drop:
            out.append(raw)
    if stack:
        raise SourceError(f"{name}: an !#if without its !#endif")
    return "\n".join(out)


def without_brave_scriptlets(text, title):
    """Brave's own scriptlets are for Brave's own lists (the packager's enforceBraveDirectives)."""
    if title.startswith("Brave "):
        return text
    return "\n".join(line for line in text.split("\n") if "+js(brave-" not in line)


def easylist_age(text, now):
    m = re.search(r"^! Last modified: (\d+ \w+ \d{4} \d\d:\d\d) UTC", text, re.M)
    if not m:
        raise SourceError("EasyList has no 'Last modified' line")
    made = dt.datetime.strptime(m[1], "%d %b %Y %H:%M").replace(tzinfo=dt.timezone.utc)
    return made, (now - made).total_seconds() / 86400


def ublock_resources(work):
    pin = json.loads(fetch(UBLOCK_PIN))
    sha = pin.get("sha", "")
    if pin.get("type") != "submodule" or not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise SourceError("brave-core-crx-packager no longer pins uBlock as a submodule")
    tree = work / "ublock"
    tree.mkdir()
    with tarfile.open(fileobj=io.BytesIO(fetch(UBLOCK_TARBALL.format(sha=sha))), mode="r:gz") as t:
        for m in t:
            inner = m.name.partition("/")[2]
            if m.isfile() and inner.startswith(("src/js/", "src/web_accessible_resources/")):
                m.name = inner
                t.extract(m, tree, filter="data")
    script = HERE / "ubo_resources.mjs"
    node = shutil.which("node") or sys.exit("[lists] node is not on PATH")
    # No network (a namespace of its own), no environment, reads only its script and uBlock's files.
    r = subprocess.run(["unshare", "-rn", node, "--permission", f"--allow-fs-read={script}", f"--allow-fs-read={tree}",
                        str(script), str(tree)], cwd=tree, env={"NO_COLOR": "1"}, capture_output=True, timeout=120)
    if r.returncode:
        raise SourceError(f"uBlock {sha[:12]}: {r.stderr.decode(errors='replace').strip()[-600:]}")
    return json.loads(r.stdout), sha


def build(out):
    now = dt.datetime.now(dt.timezone.utc)
    catalog = {e.get("uuid"): e for e in json.loads(fetch(CATALOG))}
    missing = [i for i in CATALOG_ENTRIES if i not in catalog]
    if missing:
        raise SourceError(f"the catalog has no entry {missing}")
    texts, sources = {}, []
    for url in [EASYLIST, EASYPRIVACY] + [s["url"] for i in CATALOG_ENTRIES for s in catalog[i]["sources"]]:
        if url not in texts:
            texts[url] = fetch_list(url)
            sources.append({"url": url, "sha256": hashlib.sha256(texts[url].encode()).hexdigest()})
    made, age = easylist_age(texts[EASYLIST], now)
    if age > MAX_AGE_DAYS:
        raise SourceError(f"EasyList is {age:.1f} days old ({made:%Y-%m-%d %H:%M} UTC): the source itself is stale")

    filters = (f"! Sumo Shields bundled filter set: EasyList + EasyPrivacy\n! Generated {now:%Y-%m-%dT%H:%M:%SZ}\n"
               + texts[EASYLIST].rstrip("\n") + "\n" + texts[EASYPRIVACY].rstrip("\n") + "\n")
    parts = []
    for i in CATALOG_ENTRIES:
        for s in catalog[i]["sources"]:
            title = s.get("title") or catalog[i]["title"]
            parts.append(without_brave_scriptlets(preprocess(texts[s["url"]], s["url"]), title))
    with tempfile.TemporaryDirectory(prefix="sumo-lists-") as work:
        ublock, sha = ublock_resources(Path(work))
    brave = json.loads(fetch(BRAVE_RESOURCES))
    # The packager's order: uBlock's redirects, Brave's, uBlock's scriptlets.
    resources = ublock["redirects"] + brave + ublock["scriptlets"]

    out.mkdir(parents=True, exist_ok=True)
    (out / "sumo_filters.txt").write_text(filters, encoding="utf-8", newline="\n")
    (out / "sumo_scriptlets.txt").write_text("\n".join(parts), encoding="utf-8", newline="\n")
    (out / "sumo_resources.json").write_text(json.dumps(resources, separators=(",", ":"), ensure_ascii=False),
                                             encoding="utf-8", newline="\n")
    (out / "sources.json").write_text(json.dumps({
        "built": f"{now:%Y-%m-%dT%H:%M:%SZ}", "easylist_modified": f"{made:%Y-%m-%dT%H:%M:%SZ}", "ublock_commit": sha,
        "lists": sources}, indent=2) + "\n")
    print(f"[lists] built from {len(sources)} lists, EasyList of {made:%Y-%m-%d %H:%M} UTC, uBlock {sha[:12]}, "
          f"{len(resources)} resources -> {out}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, type=Path)
    a = ap.parse_args()
    try:
        build(a.out)
    except SourceError as e:
        sys.exit(f"[lists] {e}")


if __name__ == "__main__":
    main()
