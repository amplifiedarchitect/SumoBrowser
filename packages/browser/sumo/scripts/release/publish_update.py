#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""publish_update.py: the static files of Sumo's update server (amplifiedarchitect.com/sumo/).

The official build (sumo_official_build, chrome/browser/sumo_update) reads these files; a
build from the source reads none. Every file here is plain static content: upload the site
folder as it is. The Ed25519 private key stays outside the source tree (the script refuses
a key inside it) and never appears in a file or log.

Installers, packages and the CRX never go into the site (the site serves only small signed
manifests): they go into --assets DIR, which is uploaded as the release's files on GitHub,
and the feeds point at --assets-url (that release's download address, ending in '/').
SHA256SUMS in DIR lists every file there.

  keygen  --key PATH                       new private key (base64 seed); prints the public key
  pubkey  --key PATH                       prints the public key (sumo_update_public_key)
  appcast --key PATH --site DIR --assets DIR --assets-url URL --installer EXE --chromium 159.0.8154.59 --release N
                                           <assets>/Sumo-<feed version>-setup.exe + appcast.xml
                                           (the update dialog shows this release's notes, the
                                           What's New page's HTML)
          [--small-update EXE]             the feed offers <assets>/Sumo-<feed version>-update.exe, this
                                           release's changes (small_update.py), instead of the full
                                           installer, which stays in <assets> for it and for first installs
  extension --site DIR --assets DIR --assets-url URL --crx FILE --id ID --version V --min-browser B
                                           <assets>/<id>-<V>.crx + update-manifest.xml +
                                           extensions.json (the catalog the browser reads)
  server  --key PATH --site DIR --assets DIR --assets-url URL --version V --min-browser B [--target T ...]
                                           the assistant's engine, which updates apart from the browser:
                                           <assets>/sumo-server-<T>-<V>.zip (the whole staged engine folder,
                                           resources/binaries/sumo_server/<T>) + server/appcast.xml, one signed
                                           archive per target (default windows-x64 linux-x64)
                                           --min-browser: the oldest Sumo (as About shows it) the agent works with;
                                           an older one keeps the agent it has. Its home: "minBrowserVersion" in
                                           packages/agent/apps/server/package.json
  filters --key PATH --site DIR --lists DIR
                                           filters/<lists>, each also gzipped (<list>.gz, what the browser
                                           downloads) + manifest.json + manifest.json.sig
  asset   --assets DIR --file FILE          a release file no feed names (the Windows installer from
                                           site.json windows_setup, the APK): into <assets>, with SHA256SUMS
  android --key PATH --site DIR --version V
                                           android/latest.json + latest.json.sig: the newest release for phones
                                           (the app's version name). A Sumo installed from GitHub shows
                                           "A new version of Sumo is available" when its own is older
  notices --key PATH --site DIR --catalog FILE
                                           notices/catalog.json + catalog.json.sig (Sumo notifications),
                                           signed with a notices key (sumo_notices_public_keys), never the
                                           update key; "serial" is set above the last one published, so
                                           the browser refuses an older catalog played back
  store   --out DIR --release N --name NAME --publisher "CN=..." --publisher-display-name P [--build DIR]
                                           the Microsoft Store upload (release-plan section 9): the
                                           unsigned MSIX with Partner Center's identity (make-msix.py;
                                           Microsoft signs it after review) + whats-new.txt, this
                                           release's notes for the Store's "What's new" field
  aptkey  --gnupghome DIR                  new OpenPGP signing key for the apt repository (outside the source;
                                           back it up: losing it strands every apt install); prints its id
  apt     --gnupghome DIR --site DIR --assets DIR --assets-url URL --deb FILE [--appimage FILE]
                                           linux/apt/dists/stable/ (Packages, Release, InRelease, Release.gpg)
                                           and linux/sumo-archive-keyring.gpg, the public key a .deb install
                                           trusts; the signatures are checked before it returns. Packages names
                                           pool/<release tag>/<deb>, which the server redirects to the .deb in
                                           <assets> on GitHub (site/caddy). --appimage: the AppImage into
                                           <assets>, its .zsync into linux/ pointing there

Run from packages/browser: uv run python sumo/scripts/release/publish_update.py <command> ...
"""
import argparse
import base64
import datetime as dt
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from xml.sax.saxutils import quoteattr

PKG = Path(__file__).resolve().parents[3]          # packages/browser
REPO = PKG.parents[1]
sys.path[:0] = [str(PKG), str(Path(__file__).resolve().parent)]

import small_update  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402
from cryptography.hazmat.primitives.serialization import (  # noqa: E402
    Encoding, PublicFormat)

BASE_URL = "https://amplifiedarchitect.com/sumo/"
NOTES = PKG / "sumo/overlay/chrome/browser/sumo_whats_new/notes"
ENGINES = PKG / "resources/binaries/sumo_server"    # build_sumo_agent.sh --server stages it, per target
# The engine's targets as its updater names them (sumo_appcast_parser.cc: sparkle:os, sparkle:arch).
ENGINE_TARGETS = {"windows-x64": ("windows", "x86_64"), "linux-x64": ("linux", "x86_64"),
                  "darwin-arm64": ("macos", "arm64"), "darwin-x64": ("macos", "x86_64")}
ENGINE_ARCHIVE_MAX = 200 * 1024 * 1024  # what a Sumo before release 11 downloads at most
CODE_ARCHIVE_MAX = 32 * 1024 * 1024     # kMaxUpdatePackageSize: the browser downloads no larger one
STORE_NOTES_MAX = 1500  # Partner Center's "What's new in this version"


def die(msg):
    sys.exit(f"[publish] {msg}")


def check_key_path(path: Path):
    p = path.resolve()
    if p == REPO or REPO in p.parents:
        die(f"{path}: the signing key must live outside the source tree ({REPO})")


def load_key(path: Path) -> Ed25519PrivateKey:
    check_key_path(path)
    raw = base64.b64decode(path.read_text().strip())
    if len(raw) not in (32, 64):          # a seed, or Sparkle's seed + public key
        die(f"{path}: not an Ed25519 key (expected a base64 32-byte seed)")
    return Ed25519PrivateKey.from_private_bytes(raw[:32])


def public_b64(key: Ed25519PrivateKey) -> str:
    return base64.b64encode(key.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)).decode()


def sign_b64(key: Ed25519PrivateKey, data: bytes) -> str:
    return base64.b64encode(key.sign(data)).decode()


def release_assets(a):
    """The release's file folder and its download address (GitHub Releases), both required. A loopback http
    address is the update test's local feed (verify-update.py); a real release is https."""
    local = a.assets_url.startswith(("http://127.0.0.1:", "http://localhost:"))
    if not (a.assets_url.startswith("https://") or local) or not a.assets_url.endswith("/"):
        die(f"--assets-url {a.assets_url!r}: the release's https download address, ending in '/'")
    folder = Path(a.assets)
    folder.mkdir(parents=True, exist_ok=True)
    return folder, a.assets_url


def add_asset(folder: Path, src: Path, name: str):
    """Copy a file into the release folder and record it in SHA256SUMS (one line per name)."""
    shutil.copyfile(src, folder / name)
    sums = folder / "SHA256SUMS"
    lines = [ln for ln in (sums.read_text().splitlines() if sums.exists() else []) if not ln.endswith(f"  {name}")]
    h = hashlib.sha256()
    with (folder / name).open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    lines.append(f"{h.hexdigest()}  {name}")
    sums.write_text("\n".join(sorted(lines, key=lambda ln: ln.split("  ", 1)[1])) + "\n")


def cmd_keygen(a):
    path = Path(a.key)
    check_key_path(path)
    if path.exists():
        die(f"{path} exists; a new key would orphan every installed copy. Remove it yourself first.")
    key = Ed25519PrivateKey.generate()
    from cryptography.hazmat.primitives.serialization import NoEncryption, PrivateFormat
    seed = key.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(base64.b64encode(seed).decode() + "\n")
    print(public_b64(key))


def cmd_pubkey(a):
    print(public_b64(load_key(Path(a.key))))


def feed_version(chromium: str, release: int) -> str:
    """The version the browser's FeedVersion() gives: its own version, then the release. An official build of
    release N is MAJOR.N.BUILD.PATCH (chrome/VERSION's MINOR is Sumo's release field, sumo-paths.sh), so the
    installers see each fix release as newer: e.g. Chromium 160.0.8195.35, release 2 -> 160.2.8195.35.2."""
    parts = chromium.split(".")
    if len(parts) != 4 or not all(p.isdigit() for p in parts) or release < 0 or parts[1] not in ("0", str(release)):
        die(f"bad version: Chromium {chromium!r}, release {release}")
    parts[1] = str(release)
    return ".".join(parts + [str(release)])


def small_update_asset(a, assets: Path, full_url: str, version: str, installer: bytes):
    """Checks that the small update makes this very installer, or downloads it; adds it to the release."""
    if a.platform != "win":
        die("--small-update is for Windows; Sparkle on the Mac takes the .dmg")
    small = Path(a.small_update)
    update = small_update.read_update(small)
    full = {"url": full_url, "size": len(installer), "sha256": hashlib.sha256(installer).hexdigest()}
    if update["full"] != full:
        die(f"{small}: it falls back to {update['full']}, and this release's installer is {full}")
    if update["version"] != version.rsplit(".", 1)[0] or not update["from"]:
        die(f"{small}: it updates {', '.join(update['from']) or 'nothing'} to {update['version']}, not to {version}")
    name = f"Sumo-{version}-update.exe"
    add_asset(assets, small, name)
    return name, small.read_bytes()


def cmd_appcast(a):
    key = load_key(Path(a.key))
    site = Path(a.site)
    version = feed_version(a.chromium, a.release)
    installer = Path(a.installer)
    data = installer.read_bytes()
    # Windows: appcast.xml (Sumo's own updater). macOS: one Sparkle feed per architecture, the names
    # sumo_update_config.h gives the browser (kMacAppcastArm64Url, kMacAppcastX64Url).
    if a.platform == "win":
        name, feed, platform = f"Sumo-{version}-setup.exe", "appcast.xml", "win"
    else:
        if installer.suffix != ".dmg":
            die(f"{installer}: a Mac update is the signed, notarized .dmg")
        arch = {"x64": "x86_64", "arm64": "arm64"}[a.arch]
        name, platform = f"Sumo-{version}-{arch}.dmg", "macos"
        feed = "appcast-mac-x86_64.xml" if a.arch == "x64" else "appcast-mac.xml"
    assets, assets_url = release_assets(a)
    add_asset(assets, installer, name)
    if a.small_update:
        name, data = small_update_asset(a, assets, assets_url + name, version, data)
    site.mkdir(parents=True, exist_ok=True)
    # The build library's appcast renderer, with Sumo's product and its own feeds.
    from bos_build.release.feeds.render import render_browser_appcast
    from bos_build.release.feeds.spec import FeedSpec
    spec = FeedSpec(key=feed, kind="browser", product="sumo", channel="prod",
                    title="Sumo", link=BASE_URL, platform=platform)
    artifact = {"url": assets_url + name, "filename": name,
                "sparkle_signature": sign_b64(key, data), "sparkle_length": len(data)}
    notes = release_notes()
    (site / feed).write_text(render_browser_appcast(
        spec, artifact, version, version, dt.datetime.now(dt.timezone.utc).isoformat(),
        release_notes_html=notes_html(notes.read_text(encoding="utf-8"))))
    print(f"[publish] {feed} -> {version} ({name}, {len(data)} bytes; notes {notes.name})")


def browser_version(v: str) -> str:
    """A Sumo version as About shows it and the browser compares it: MAJOR.<release>.BUILD.PATCH."""
    if not re.fullmatch(r"\d+\.\d+\.\d+\.\d+", v):
        die(f"--min-browser {v!r}: a Sumo version, e.g. 160.5.8195.35")
    return v


def cmd_extension(a):
    min_browser = browser_version(a.min_browser)
    site = Path(a.site) / "extensions"
    site.mkdir(parents=True, exist_ok=True)
    assets, assets_url = release_assets(a)
    crx = Path(a.crx).read_bytes()
    name = f"{a.id}-{a.version}.crx"
    add_asset(assets, Path(a.crx), name)
    manifest_url = f"{BASE_URL}extensions/update-manifest.xml"
    # Chromium's extension update protocol (the namespace is the protocol's name, not a host).
    (site / "update-manifest.xml").write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
  <app appid={quoteattr(a.id)}>
    <updatecheck codebase={quoteattr(assets_url + name)} version={quoteattr(a.version)}
                 prodversionmin={quoteattr(min_browser)}
                 hash_sha256="{hashlib.sha256(crx).hexdigest()}" />
  </app>
</gupdate>
""")
    (site / "extensions.json").write_text(json.dumps(
        {"extensions": {a.id: {"external_update_url": manifest_url}}}, indent=2) + "\n")
    print(f"[publish] extensions: {a.id} {a.version} (Sumo {min_browser} and newer)")


def check_version(program: Path, version: str, code: Path | None = None):
    """The updater asks for the version and refuses an archive whose feed says another."""
    args = [str(program)]
    if code:
        windows = program.suffix == ".exe" and shutil.which("wslpath")
        args.append("--code=" + (subprocess.check_output(["wslpath", "-w", str(code)], text=True).strip() if windows else str(code)))
    try:
        says = subprocess.run([*args, "--version"], capture_output=True, text=True, timeout=60).stdout.strip()
    except OSError as e:
        die(f"{program} does not run here, so its version can't be checked ({e.strerror})")
    if says != version:
        die(f"{code or program} is version {says or '?'}, not {version}")


def pack_resources(folder: Path, out: Path):
    """The archive the updater unpacks into <version>/."""
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(p for p in (folder / "resources").rglob("*") if p.is_file()):
            name = p.relative_to(folder).as_posix()
            entry = zipfile.ZipInfo(name)          # a fixed date: the same files give the same archive
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.create_system = 3                # Unix, so the mode below (Linux needs it) counts
            entry.external_attr = (0o100755 if name.startswith("resources/bin/") else 0o100644) << 16
            entry.file_size = p.stat().st_size
            with p.open("rb") as src, z.open(entry, "w") as dst:
                shutil.copyfileobj(src, dst, 1 << 20)


def code_archive(code: Path, program: Path, version: str, out: Path) -> str:
    """Sumo's own code alone, which the installed program runs. Returns the Bun it needs."""
    for need in ("server.code.gz", "bun_version.txt", "db/migrations"):
        if not (code / "resources" / need).exists():
            die(f"{code}/resources/{need}: missing (build_sumo_agent.sh --server stages an update's code)")
    check_version(program, version, code / "resources/server.code.gz")
    pack_resources(code, out)
    if out.stat().st_size > CODE_ARCHIVE_MAX:
        die(f"{out.name}: {out.stat().st_size} bytes; the browser downloads at most {CODE_ARCHIVE_MAX}")
    return (code / "resources/bun_version.txt").read_text().strip()


def engine_archive(engine: Path, exe: str, version: str, out: Path):
    """The whole program: the staged folder as the browser ships it. A Sumo before release 11 updates with it."""
    program = engine / f"resources/bin/sumo_server{exe}"
    for need in (program, engine / "resources/db/migrations"):
        if not need.exists():
            die(f"{need}: missing (build_sumo_agent.sh --server stages the engine)")
    # The program holds the one Bun an engine needs; a second one is 100 MB for nothing.
    if extra := [p.name for p in program.parent.rglob("*") if p.is_file() and p != program]:
        die(f"{program.parent}: {', '.join(extra)} beside the program (staged by an older build_sumo_agent.sh?)")
    check_version(program, version)
    pack_resources(engine, out)
    if out.stat().st_size > ENGINE_ARCHIVE_MAX:
        die(f"{out.name}: {out.stat().st_size} bytes; the browser downloads at most {ENGINE_ARCHIVE_MAX}")


def cmd_server(a):
    key = load_key(Path(a.key))
    min_browser = browser_version(a.min_browser)
    if not re.fullmatch(r"\d+\.\d+\.\d+", a.version):
        die(f"--version {a.version!r}: the engine's own version, e.g. 0.0.216")
    assets, assets_url = release_assets(a)
    enclosures = []
    targets = a.target or ["windows-x64", "linux-x64"]
    with tempfile.TemporaryDirectory(dir=assets.parent) as tmp:
        for target in targets:
            system, arch = ENGINE_TARGETS[target]
            name = f"sumo-server-{target}-{a.version}.zip"
            archive = Path(tmp) / name
            engine_archive(Path(a.engines) / target, ".exe" if system == "windows" else "", a.version, archive)
            data = archive.read_bytes()
            add_asset(assets, archive, name)
            enclosures.append(f"""      <enclosure url={quoteattr(assets_url + name)}
                 sparkle:os="{system}" sparkle:arch="{arch}"
                 sparkle:edSignature="{sign_b64(key, data)}"
                 length="{len(data)}" type="application/zip" />""")
            print(f"[publish] engine {a.version} for {target}: {name}, {len(data)} bytes")
        # Its own element: an older Sumo passes over it, and takes the first enclosure of its system.
        name = f"sumo-server-code-{a.version}.zip"
        archive = Path(tmp) / name
        program = Path(a.engines) / targets[0] / ("resources/bin/sumo_server" + (".exe" if ENGINE_TARGETS[targets[0]][0] == "windows" else ""))
        runtime = code_archive(Path(a.engines) / "code", program, a.version, archive)
        data = archive.read_bytes()
        add_asset(assets, archive, name)
        enclosures.append(f"""      <sumo:code url={quoteattr(assets_url + name)}
                 sumo:runtime="{runtime}"
                 sparkle:edSignature="{sign_b64(key, data)}"
                 length="{len(data)}" type="application/zip" />""")
        print(f"[publish] its code alone, for Bun {runtime} and newer: {name}, {len(data)} bytes")
    site = Path(a.site) / "server"
    site.mkdir(parents=True, exist_ok=True)
    # sumo_appcast_parser.cc reads this; every element on its own line (its reader skips one that touches the last).
    (site / "appcast.xml").write_text(f"""<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle" xmlns:sumo="urn:sumo:update">
  <channel>
    <title>Sumo's assistant engine</title>
    <item>
      <title>Sumo's assistant engine {a.version}</title>
      <sparkle:version>{a.version}</sparkle:version>
      <sumo:minimumBrowserVersion>{min_browser}</sumo:minimumBrowserVersion>
      <pubDate>{dt.datetime.now(dt.timezone.utc).strftime("%a, %d %b %Y %H:%M:%S +0000")}</pubDate>
{chr(10).join(enclosures)}
    </item>
  </channel>
</rss>
""")
    print(f"[publish] server/appcast.xml -> {a.version} (Sumo {min_browser} and newer)")


def cmd_filters(a):
    key = load_key(Path(a.key))
    src, site = Path(a.lists), Path(a.site) / "filters"
    # The names the browser accepts (SumoFilterUpdater::kListNames).
    known = {"sumo_filters.txt", "sumo_scriptlets.txt", "sumo_resources.json"}
    lists = sorted(p for p in src.iterdir() if p.is_file() and p.name in known)
    if not lists:
        die(f"none of {sorted(known)} in {src}")
    site.mkdir(parents=True, exist_ok=True)
    entries = []
    for p in lists:
        data = p.read_bytes()
        shutil.copyfile(p, site / p.name)
        packed = gzip.compress(data, 9, mtime=0)
        (site / f"{p.name}.gz").write_bytes(packed)
        # sha256 and size are what a Sumo before release 6 reads: the plain list stays in the feed for it.
        entries.append({"name": p.name, "sha256": hashlib.sha256(data).hexdigest(), "size": len(data),
                        "gz_sha256": hashlib.sha256(packed).hexdigest(), "gz_size": len(packed)})
    manifest = json.dumps({
        "version": dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d%H%M%S"),
        "lists": entries,
    }, indent=2).encode() + b"\n"
    (site / "manifest.json").write_bytes(manifest)
    (site / "manifest.json.sig").write_text(sign_b64(key, manifest) + "\n")
    print(f"[publish] filters: {len(entries)} lists, manifest signed")


def cmd_asset(a):
    """A release file no feed names (the first-install Windows installer, the Android APK): into the release's
    files folder, recorded in SHA256SUMS. The site links it by name (site/site.json)."""
    src = Path(a.file)
    if not src.is_file():
        die(f"{src}: no such file")
    folder = Path(a.assets)
    folder.mkdir(parents=True, exist_ok=True)
    add_asset(folder, src, src.name)
    print(f"[publish] asset: {src.name} ({src.stat().st_size} bytes) -> {folder}")


def cmd_android(a):
    """The key's name is the app's (kAppVersionKey, sumo_filter_lists.cc): a signed file of another feed has no such
    key, so it can't be played back as this one."""
    if not re.fullmatch(r"\d+(\.\d+){1,3}", a.version):
        die(f"{a.version}: not a version name (1.103.2)")
    key = load_key(Path(a.key))
    site = Path(a.site) / "android"
    site.mkdir(parents=True, exist_ok=True)
    data = json.dumps({"android_version": a.version}).encode() + b"\n"
    (site / "latest.json").write_bytes(data)
    (site / "latest.json.sig").write_text(sign_b64(key, data) + "\n")
    print(f"[publish] android: {a.version} is the newest release for phones, signed")


def cmd_notices(a):
    """Sumo notifications: the catalog (notices-pusher.py's format) and its signature, which the
    official build checks (SumoNoticesService) before it shows anything."""
    key = load_key(Path(a.key))
    # The official build reads a catalog signed by one of its notices keys only (SUMO_NOTICES_
    # PUBLIC_KEYS in sumo-local.env, the build's sumo_notices_public_keys).
    pinned = [k for k in os.environ.get("SUMO_NOTICES_PUBLIC_KEYS", "").split(",") if k]
    if pinned and public_b64(key) not in pinned:
        die(f"{a.key} is not one of SUMO_NOTICES_PUBLIC_KEYS: the browser would refuse this catalog")
    try:
        catalog = json.loads(Path(a.catalog).read_bytes())
        notices = catalog["notices"]
        assert isinstance(catalog, dict) and isinstance(notices, list)
    except (ValueError, KeyError, TypeError, AssertionError):
        die(f"{a.catalog}: not a catalog (expected {{\"notices\": [...]}})")
    site = Path(a.site) / "notices"
    # The serial: the publish time, and always above the catalog published last.
    last = 0
    try:
        last = int(json.loads((site / "catalog.json").read_bytes()).get("serial", 0))
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    serial = max(int(time.time()), last + 1)
    catalog = {"serial": serial, **{k: v for k, v in catalog.items() if k != "serial"}}
    data = (json.dumps(catalog, ensure_ascii=False, indent=1) + "\n").encode()
    if len(data) > 512 * 1024:
        die(f"{a.catalog}: {len(data)} bytes; the browser reads at most 512 KiB")
    site.mkdir(parents=True, exist_ok=True)
    (site / "catalog.json").write_bytes(data)
    (site / "catalog.json.sig").write_text(sign_b64(key, data) + "\n")
    print(f"[publish] notices: {len(notices)} notice(s), serial {serial}, catalog signed")


def feature_version() -> str:
    """Sumo's feature version (resources/SUMO_VERSION MAJOR.MINOR, 0.53), as What's New uses it."""
    v = dict(re.findall(r"^SUMO_(MAJOR|MINOR)=(\d+)", (PKG / "resources/SUMO_VERSION").read_text(), re.M))
    return f"{v['MAJOR']}.{v['MINOR']}"


def notes_text(md: str) -> str:
    """A release's notes (sumo_whats_new/notes/<version>.md, the page's Markdown) as plain text."""
    out, joinable = [], False
    for raw in md.splitlines():
        line = raw.strip()
        if not line:
            joinable = False
            continue
        if line.startswith("# "):            # the title: the Store shows the version itself
            joinable = False
            continue
        if line.startswith("## "):
            out += ["", line[3:]]
            joinable = False
        elif line.startswith("- "):
            out.append("• " + line[2:])
            joinable = True
        elif joinable:
            out[-1] += " " + line
        else:
            out += ["", line] if out else [line]
            joinable = True
    text = "\n".join(out)
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"`(.+?)`", r"\1", text)
    text = re.sub(r"\[(.+?)\]\((.+?)\)", r"\1", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def store_notes(md: str) -> str:
    """The newest release's part of the notes; the whole page for a first release."""
    newest = re.search(r"^## Release \d+\n(.*?)(?=^## |\Z)", md, re.M | re.S)
    return notes_text(newest[1] if newest else md)


def release_notes() -> Path:
    """This release's notes file (notes/<feature version>.md): What's New, the appcast and the Store read it."""
    notes = NOTES / f"{feature_version()}.md"
    if not notes.exists():
        die(f"no release notes {notes}")
    return notes


# The update dialog is light whatever Windows is set to, and draws the notes in a bare web view that follows dark mode:
# without colors of their own they stood as a black box in a light window. Light always.
NOTES_STYLE = """<style>
:root { color-scheme: light; }
body { margin: 14px 18px; background: #ffffff; color: #1f1f1f; font: 14px/1.55 "Segoe UI", system-ui, sans-serif; }
h2 { font-size: 18px; margin: 0 0 6px; }
h3 { font-size: 14px; margin: 16px 0 4px; }
p, ul { margin: 0 0 8px; }
ul { padding-left: 20px; }
li { margin: 3px 0; }
code { font-family: Consolas, monospace; background: #0000000f; border-radius: 4px; padding: 1px 4px; }
</style>
"""


def notes_html(md: str) -> str:
    """The notes as the HTML the What's New page shows (generate_page.render), for the appcast."""
    import importlib.util
    spec = importlib.util.spec_from_file_location("generate_page", NOTES.parent / "generate_page.py")
    page = importlib.util.module_from_spec(spec)
    keep, sys.dont_write_bytecode = sys.dont_write_bytecode, True   # no __pycache__ in the overlay
    try:
        spec.loader.exec_module(page)
    finally:
        sys.dont_write_bytecode = keep
    return NOTES_STYLE + page.render(md)


APT_KEY_NAME = "Sumo Linux packages (Amplified Architect)"
APT_SUITE = "stable"


def gpg(home: Path, *args, **kw):
    return subprocess.run(["gpg", "--homedir", str(home), "--batch", "--quiet", *args],
                          check=True, capture_output=True, **kw)


def apt_key_id(home: Path) -> str:
    out = gpg(home, "--list-secret-keys", "--with-colons", text=True).stdout
    fprs = [line.split(":")[9] for line in out.splitlines() if line.startswith("fpr:")]
    if not fprs:
        die(f"{home}: no apt signing key (make one: aptkey --gnupghome {home})")
    return fprs[0]


def cmd_aptkey(a):
    home = Path(a.gnupghome)
    check_key_path(home)
    if home.exists() and any(home.iterdir()):
        die(f"{home} is not empty; a new key would orphan every apt install. Remove it yourself first.")
    home.mkdir(parents=True, exist_ok=True)
    os.chmod(home, 0o700)
    # Ed25519, no expiry: apt (gpgv) checks it on every update, and an expired key would stop them all.
    gpg(home, "--passphrase", "", "--quick-gen-key", APT_KEY_NAME, "ed25519", "sign", "never")
    print(apt_key_id(home))


def apt_others(packages: bytes, name: str) -> bytes:
    """The entries of a Packages list, without the package called `name`."""
    entries = [e.strip(b"\n") for e in re.split(rb"\n\s*\n", packages) if e.strip()]
    return b"".join(e + b"\n\n" for e in entries if not re.search(rb"^Package: " + name.encode() + rb"$", e, re.M))


def cmd_apt(a):
    home, site, deb = Path(a.gnupghome), Path(a.site), Path(a.deb)
    check_key_path(home)
    if not deb.is_file() or deb.suffix != ".deb":
        die(f"{deb}: not a .deb")
    key = apt_key_id(home)
    assets, assets_url = release_assets(a)
    tag = "/".join(filter(None, (a.pool, assets_url.rstrip("/").rsplit("/", 1)[1])))
    repo = site / "linux/apt"
    # The .deb is listed under pool/<tag>/ and lives on GitHub: the server redirects pool/<tag>/<file> to
    # <releases>/download/<tag>/<file> (site/caddy). It sits in pool/ only while apt-ftparchive reads it.
    shutil.rmtree(repo / "pool", ignore_errors=True)
    pool = repo / "pool" / tag
    dist = repo / "dists" / APT_SUITE
    binary = dist / "main/binary-amd64"
    pool.mkdir(parents=True, exist_ok=True)
    binary.mkdir(parents=True, exist_ok=True)
    shutil.copy2(deb, pool / deb.name)
    # Packages + Release by apt's own archive tool (paths relative to the repository root).
    packages = subprocess.run(["apt-ftparchive", "packages", "pool"], cwd=repo, check=True,
                              capture_output=True).stdout
    if a.others:                                  # the repository holds more than this package: the rest stays listed
        name = re.search(rb"^Package: (\S+)$", packages, re.M)[1].decode()
        packages = apt_others(Path(a.others).read_bytes(), name) + packages
    add_asset(assets, deb, deb.name)
    shutil.rmtree(repo / "pool")
    apt_lists(site, home, packages)
    print(f"apt: {deb.name} -> {assets_url}{deb.name} (pool/{tag}/), {dist}/{{Release,InRelease,Release.gpg}}, "
          f"key {key[-16:]}")
    if a.appimage:
        publish_appimage(Path(a.appimage), site, assets, assets_url)


def apt_lists(site: Path, home: Path, packages: bytes) -> None:
    """The signed repository with exactly these entries, its key and its source file, under `site`."""
    key, dist = apt_key_id(home), site / "linux/apt/dists" / APT_SUITE
    binary = dist / "main/binary-amd64"
    binary.mkdir(parents=True, exist_ok=True)
    (binary / "Packages").write_bytes(packages)
    subprocess.run(["gzip", "-9nkf", str(binary / "Packages")], check=True)
    opts = [f"-oAPT::FTPArchive::Release::{k}={v}" for k, v in (
        ("Origin", "Sumo"), ("Label", "Sumo"), ("Suite", APT_SUITE), ("Codename", APT_SUITE),
        ("Architectures", "amd64"), ("Components", "main"),
        ("Description", "Sumo, the private-first agentic browser by Amplified Architect"))]
    for old in ("Release", "InRelease", "Release.gpg"):
        (dist / old).unlink(missing_ok=True)
    release = subprocess.run(["apt-ftparchive", *opts, "release", "."], cwd=dist, check=True,
                             capture_output=True).stdout
    (dist / "Release").write_bytes(release)
    gpg(home, "--yes", "--local-user", key, "--digest-algo", "SHA512", "--clearsign",
        "-o", str(dist / "InRelease"), str(dist / "Release"))
    gpg(home, "--yes", "--local-user", key, "--digest-algo", "SHA512", "--armor", "--detach-sign",
        "-o", str(dist / "Release.gpg"), str(dist / "Release"))
    keyring = site / "linux/sumo-archive-keyring.gpg"
    keyring.write_bytes(gpg(home, "--export", key).stdout)
    # Check as apt does: gpgv against the published keyring only.
    for args in (["--keyring", str(keyring.resolve()), str(dist / "InRelease")],
                 ["--keyring", str(keyring.resolve()), str(dist / "Release.gpg"), str(dist / "Release")]):
        r = subprocess.run(["gpgv", *args], capture_output=True, text=True)
        if r.returncode:
            die(f"signature check failed: {r.stderr.strip()}")
    sources = site / "linux/sumo.sources"
    sources.write_text(
        "Types: deb\n"
        f"URIs: {BASE_URL}linux/apt\n"
        f"Suites: {APT_SUITE}\n"
        "Components: main\n"
        "Architectures: amd64\n"
        "Signed-By: /usr/share/keyrings/sumo-archive-keyring.gpg\n")


APPIMAGE_LATEST = "Sumo-latest-x86_64.AppImage"


def publish_appimage(image, site, assets, assets_url):
    """The AppImage into the release's files, its .zsync as the 'latest' every installed AppImage reads.

    package-linux.py --official embeds zsync|<site>/linux/Sumo-latest-x86_64.AppImage.zsync. The .zsync
    names the AppImage by a relative URL; the copy on the site names it by its absolute address on GitHub
    (only the header's URL line changes: the block checksums cover the AppImage, not the header)."""
    zsync = image.with_name(image.name + ".zsync")
    if not image.is_file() or not zsync.is_file():
        die(f"{image}: needs the AppImage and its .zsync (package-linux.py --official)")
    want = f"zsync|{BASE_URL}linux/{APPIMAGE_LATEST}.zsync"
    if want.encode() not in image.read_bytes()[:1 << 20]:  # the runtime's .upd_info section
        die(f"{image.name}: no update information '{want}' (not an official build)")
    head = zsync.read_bytes().split(b"\n\n", 1)[0].decode()
    fields = dict(line.split(": ", 1) for line in head.splitlines() if ": " in line)
    if fields.get("URL") != image.name or int(fields.get("Length", -1)) != image.stat().st_size:
        die(f"{zsync.name}: does not describe {image.name}")
    sha1 = hashlib.sha1()
    with image.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            sha1.update(chunk)
    if fields.get("SHA-1") != sha1.hexdigest():
        die(f"{zsync.name}: SHA-1 does not match {image.name}")
    out = site / "linux"
    out.mkdir(parents=True, exist_ok=True)
    add_asset(assets, image, image.name)
    head_b, body = zsync.read_bytes().split(b"\n\n", 1)
    head_b = re.sub(rb"(?m)^URL: .*$", f"URL: {assets_url}{image.name}".encode(), head_b, count=1)
    (out / f"{APPIMAGE_LATEST}.zsync").write_bytes(head_b + b"\n\n" + body)
    for stale in out.glob("Sumo-*.AppImage"):   # an AppImage left by an older publish: never served from here
        stale.unlink()
    print(f"appimage: {image.name} -> {assets_url}{image.name}, {out / APPIMAGE_LATEST}.zsync")



def cmd_store(a):
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    notes = release_notes()
    text = store_notes(notes.read_text())
    if len(text) > STORE_NOTES_MAX:
        die(f"{notes.name}: {len(text)} characters; the Store takes {STORE_NOTES_MAX}")
    cmd = [sys.executable, str(PKG / "sumo/scripts/make-msix.py"), "--sign", "none", "--out", str(out),
           "--release", str(a.release), "--name", a.name, "--publisher", a.publisher,
           "--publisher-display-name", a.publisher_display_name]
    if a.build:
        cmd += ["--build", a.build]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        die(f"make-msix.py failed:\n{r.stderr or r.stdout}")
    (out / "whats-new.txt").write_text(text + "\n", encoding="utf-8")
    package = re.findall(r"^package \(\d+ MB\): (.+)$", r.stdout, re.M)
    print(f"[publish] store upload: {package[-1] if package else '?'} + whats-new.txt ({len(text)} characters)")


def assets_args(s):
    s.add_argument("--assets", required=True, help="the release's files folder (uploaded to GitHub Releases)")
    s.add_argument("--assets-url", required=True,
                   help="that release's download address, e.g. https://github.com/OWNER/REPO/releases/download/TAG/")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("keygen"); s.add_argument("--key", required=True); s.set_defaults(f=cmd_keygen)
    s = sub.add_parser("pubkey"); s.add_argument("--key", required=True); s.set_defaults(f=cmd_pubkey)
    s = sub.add_parser("appcast")
    for k in ("--key", "--site", "--installer", "--chromium"):
        s.add_argument(k, required=True)
    s.add_argument("--release", type=int, required=True)
    s.add_argument("--platform", choices=("win", "mac"), default="win")
    s.add_argument("--arch", choices=("x64", "arm64"), default="x64", help="mac only")
    s.add_argument("--small-update", help="this release's changes (small_update.py); the feed offers it")
    assets_args(s)
    s.set_defaults(f=cmd_appcast)
    s = sub.add_parser("extension")
    for k in ("--site", "--crx", "--id", "--version", "--min-browser"):
        s.add_argument(k, required=True)
    assets_args(s)
    s.set_defaults(f=cmd_extension)
    s = sub.add_parser("server")
    for k in ("--key", "--site", "--version", "--min-browser"):
        s.add_argument(k, required=True)
    s.add_argument("--engines", default=str(ENGINES), help="the staged engines' folder, one folder per target")
    s.add_argument("--target", action="append", choices=sorted(ENGINE_TARGETS))
    assets_args(s)
    s.set_defaults(f=cmd_server)
    s = sub.add_parser("filters")
    for k in ("--key", "--site", "--lists"):
        s.add_argument(k, required=True)
    s.set_defaults(f=cmd_filters)
    s = sub.add_parser("asset")
    s.add_argument("--assets", required=True, help="the release's files folder (uploaded to GitHub Releases)")
    s.add_argument("--file", required=True)
    s.set_defaults(f=cmd_asset)
    s = sub.add_parser("android")
    for k in ("--key", "--site", "--version"):
        s.add_argument(k, required=True)
    s.set_defaults(f=cmd_android)
    s = sub.add_parser("notices")
    for k in ("--key", "--site", "--catalog"):
        s.add_argument(k, required=True)
    s.set_defaults(f=cmd_notices)
    s = sub.add_parser("store")
    for k in ("--out", "--name", "--publisher", "--publisher-display-name"):
        s.add_argument(k, required=True)
    s.add_argument("--release", type=int, required=True)
    s.add_argument("--build")
    s.set_defaults(f=cmd_store)
    s = sub.add_parser("aptkey"); s.add_argument("--gnupghome", required=True); s.set_defaults(f=cmd_aptkey)
    s = sub.add_parser("apt")
    for k in ("--gnupghome", "--site", "--deb"):
        s.add_argument(k, required=True)
    s.add_argument("--appimage", help="also publish this official AppImage and its .zsync as the latest")
    s.add_argument("--others", help="the Packages list that is live: every other package in it stays")
    s.add_argument("--pool", default="", help="a folder in pool/ for a product with a GitHub repository of its own")
    assets_args(s)
    s.set_defaults(f=cmd_apt)
    a = ap.parse_args(argv)
    a.f(a)


if __name__ == "__main__":
    main()
