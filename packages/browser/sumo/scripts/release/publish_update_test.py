#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Tests for publish_update.py: run from packages/browser with
uv run python -m unittest sumo/scripts/release/publish_update_test.py"""
import base64
import contextlib
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from unittest import mock
import xml.etree.ElementTree as ET
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import publish_update as pu  # noqa: E402
import small_update as su  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey  # noqa: E402

SPARKLE = "{http://www.andymatuschak.org/xml-namespaces/sparkle}"


def run(*argv):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        pu.main(list(argv))
    return out.getvalue().strip()


class PublishUpdateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.key = self.tmp / "keys" / "update.key"
        self.pub = Ed25519PublicKey.from_public_bytes(
            base64.b64decode(run("keygen", "--key", str(self.key))))
        self.site = self.tmp / "site"
        self.assets = self.tmp / "assets"
        self.url = "https://github.com/owner/sumo/releases/download/v159.0.8154.59/"
        self.rel = ["--assets", str(self.assets), "--assets-url", self.url]

    def small_update(self, installer: bytes, version="159.2.8154.59", url=None, name="Sumo-159.2.8154.59.2-setup.exe"):
        """A small update as small_update.py packs it: a program with one section, the package behind it."""
        header = bytearray(0x200)
        header[:2], header[0x3C:0x40] = b"MZ", (0x80).to_bytes(4, "little")
        header[0x80:0x84], header[0x86:0x88] = b"PE\0\0", (1).to_bytes(2, "little")
        header[0x98 + 16:0x98 + 24] = (0x100).to_bytes(4, "little") + (0x200).to_bytes(4, "little")
        stub = self.tmp / "stub.exe"
        stub.write_bytes(bytes(header) + b"\0" * 0x100)
        folder = self.tmp / "pack" / "package"
        folder.mkdir(parents=True, exist_ok=True)
        out = self.tmp / "update.exe"
        su.write({"version": version, "from": {"159.1.8154.59": {}},
                  "full": {"url": (url or self.url) + name, "size": len(installer),
                           "sha256": hashlib.sha256(installer).hexdigest()}}, folder, stub, out)
        return out

    def test_the_feed_offers_the_small_update_and_keeps_the_installer(self):
        exe = self.tmp / "mini_installer.exe"
        exe.write_bytes(b"MZ installer bytes")
        args = ["appcast", "--key", str(self.key), "--site", str(self.site), "--installer", str(exe),
                "--chromium", "159.0.8154.59", "--release", "2", *self.rel]
        small = self.small_update(exe.read_bytes())
        run(*args, "--small-update", str(small))
        enc = ET.parse(self.site / "appcast.xml").getroot().find("channel/item/enclosure")
        self.assertEqual(enc.get("url"), self.url + "Sumo-159.2.8154.59.2-update.exe")
        self.assertEqual(int(enc.get("length")), small.stat().st_size)
        self.pub.verify(base64.b64decode(enc.get(f"{SPARKLE}edSignature")), small.read_bytes())
        self.assertEqual({p.name for p in self.assets.iterdir()},
                         {"Sumo-159.2.8154.59.2-update.exe", "Sumo-159.2.8154.59.2-setup.exe", "SHA256SUMS"})
        # One made for another installer, another place or another version is refused.
        for wrong in (dict(installer=b"another"), dict(url="https://example.com/"), dict(version="159.3.8154.59")):
            with self.subTest(wrong), self.assertRaises(SystemExit):
                run(*args, "--small-update", str(self.small_update(**{"installer": exe.read_bytes(), **wrong})))

    def test_keygen_refuses_overwrite_and_keys_in_the_source(self):
        with self.assertRaises(SystemExit):
            run("keygen", "--key", str(self.key))
        with self.assertRaises(SystemExit):
            run("keygen", "--key", str(pu.REPO / "update.key"))
        self.assertEqual(self.key.stat().st_mode & 0o777, 0o600)

    def test_appcast_is_signed_for_the_installer(self):
        exe = self.tmp / "mini_installer.exe"
        exe.write_bytes(b"MZ installer bytes")
        run("appcast", "--key", str(self.key), "--site", str(self.site), "--installer", str(exe),
            "--chromium", "159.0.8154.59", "--release", "2", *self.rel)
        item = ET.parse(self.site / "appcast.xml").getroot().find("channel/item")
        self.assertEqual(item.find(f"{SPARKLE}version").text, "159.2.8154.59.2")
        enc = item.find("enclosure")
        self.assertEqual(enc.get("url"), self.url + "Sumo-159.2.8154.59.2-setup.exe")
        self.assertEqual(enc.get(f"{SPARKLE}os"), "windows")
        self.assertEqual(int(enc.get("length")), len(exe.read_bytes()))
        published = self.assets / "Sumo-159.2.8154.59.2-setup.exe"
        self.pub.verify(base64.b64decode(enc.get(f"{SPARKLE}edSignature")), published.read_bytes())
        # The installer is a release file, never on the site; SHA256SUMS lists it.
        self.assertEqual([p.name for p in self.site.rglob("*.exe")], [])
        self.assertIn(f"{hashlib.sha256(exe.read_bytes()).hexdigest()}  Sumo-159.2.8154.59.2-setup.exe",
                      (self.assets / "SHA256SUMS").read_text())
        # The update dialog shows this release's notes: the What's New page's HTML, as CDATA.
        notes = (pu.NOTES / f"{pu.feature_version()}.md").read_text(encoding="utf-8")
        desc = item.find("description")
        self.assertIsNone(desc.get(f"{SPARKLE}format"))
        self.assertEqual([ln.strip() for ln in desc.text.strip().splitlines()],
                         pu.notes_html(notes).splitlines())
        self.assertIn("<h2>Sumo ", desc.text)
        self.assertIn("<![CDATA[", (self.site / "appcast.xml").read_text())

    def test_bad_version_is_refused(self):
        exe = self.tmp / "x.exe"
        exe.write_bytes(b"x")
        with self.assertRaises(SystemExit):
            run("appcast", "--key", str(self.key), "--site", str(self.site), "--installer",
                str(exe), "--chromium", "159.0", "--release", "1", *self.rel)

    def test_assets_url_must_be_an_https_folder(self):
        exe = self.tmp / "x.exe"
        exe.write_bytes(b"x")
        for url in ("http://github.com/o/r/releases/download/v1/", "https://github.com/o/r/releases/download/v1"):
            with self.assertRaises(SystemExit):
                run("appcast", "--key", str(self.key), "--site", str(self.site), "--installer", str(exe),
                    "--chromium", "159.0.8154.59", "--release", "1", "--assets", str(self.assets),
                    "--assets-url", url)

    def test_extension_manifest_and_catalog(self):
        crx = self.tmp / "agent.crx"
        crx.write_bytes(b"Cr24 crx bytes")
        ext_id = "ecofhaglfmcenbodjofeljcmbjidndea"
        run("extension", "--site", str(self.site), "--crx", str(crx), "--id", ext_id,
            "--version", "0.0.165", "--min-browser", "160.5.8195.35", *self.rel)
        ns = "{http://www.google.com/update2/response}"
        app = ET.parse(self.site / "extensions" / "update-manifest.xml").getroot().find(f"{ns}app")
        self.assertEqual(app.get("appid"), ext_id)
        check = app.find(f"{ns}updatecheck")
        self.assertEqual(check.get("version"), "0.0.165")
        self.assertEqual(check.get("prodversionmin"), "160.5.8195.35")
        self.assertEqual(check.get("hash_sha256"), hashlib.sha256(crx.read_bytes()).hexdigest())
        self.assertEqual(check.get("codebase"), self.url + f"{ext_id}-0.0.165.crx")
        self.assertTrue((self.assets / f"{ext_id}-0.0.165.crx").exists())
        self.assertEqual(list(self.site.rglob("*.crx")), [])
        catalog = json.loads((self.site / "extensions" / "extensions.json").read_text())
        self.assertEqual(catalog["extensions"][ext_id]["external_update_url"],
                         pu.BASE_URL + "extensions/update-manifest.xml")

    def fake_engine(self, target, version, exe=""):
        folder = self.tmp / "engines" / target / "resources"
        (folder / "bin").mkdir(parents=True)
        (folder / "db/migrations").mkdir(parents=True)
        (folder / f"bin/sumo_server{exe}").write_text(f"#!/bin/sh\necho {version}\n")
        (folder / f"bin/sumo_server{exe}").chmod(0o755)
        (folder / "db/migrations/0000.sql").write_text("select 1;\n")

    def fake_code(self, runtime="1.3.10"):
        folder = self.tmp / "engines/code/resources"
        (folder / "db/migrations").mkdir(parents=True)
        (folder / "db/migrations/0000.sql").write_text("select 1;\n")
        (folder / "server.code.gz").write_bytes(b"packed")
        (folder / "bun_version.txt").write_text(runtime)
        return folder

    def server(self, *more, version="0.0.216"):
        run("server", "--key", str(self.key), "--site", str(self.site), "--engines", str(self.tmp / "engines"),
            "--version", version, "--min-browser", "160.5.8195.35", *more, *self.rel)

    def test_the_engine_feed_names_one_signed_archive_per_target(self):
        self.fake_engine("windows-x64", "0.0.216", ".exe")
        self.fake_engine("linux-x64", "0.0.216")
        self.fake_code()
        self.server()
        item = ET.parse(self.site / "server/appcast.xml").getroot().find("channel/item")
        self.assertEqual(item.find(f"{SPARKLE}version").text, "0.0.216")
        self.assertEqual(item.find("{urn:sumo:update}minimumBrowserVersion").text, "160.5.8195.35")
        found = {}
        for enc in item.findall("enclosure"):
            name = enc.get("url").removeprefix(self.url)
            data = (self.assets / name).read_bytes()
            self.pub.verify(base64.b64decode(enc.get(f"{SPARKLE}edSignature")), data)
            self.assertEqual(int(enc.get("length")), len(data))
            self.assertIn(f"{hashlib.sha256(data).hexdigest()}  {name}", (self.assets / "SHA256SUMS").read_text())
            found[enc.get(f"{SPARKLE}os"), enc.get(f"{SPARKLE}arch")] = name
        self.assertEqual(found, {("windows", "x86_64"): "sumo-server-windows-x64-0.0.216.zip",
                                 ("linux", "x86_64"): "sumo-server-linux-x64-0.0.216.zip"})
        # What the updater unpacks into versions/0.0.216/: resources/, its programs runnable on Linux.
        with zipfile.ZipFile(self.assets / found["linux", "x86_64"]) as z:
            self.assertEqual({i.filename: i.external_attr >> 16 & 0o777 for i in z.infolist()},
                             {"resources/bin/sumo_server": 0o755, "resources/db/migrations/0000.sql": 0o644})
        # The code alone, for every system: an element of its own, so an older Sumo's first enclosure stays the program.
        code = item.find("{urn:sumo:update}code")
        self.assertEqual(code.get("url"), self.url + "sumo-server-code-0.0.216.zip")
        self.assertEqual(code.get("{urn:sumo:update}runtime"), "1.3.10")
        data = (self.assets / "sumo-server-code-0.0.216.zip").read_bytes()
        self.pub.verify(base64.b64decode(code.get(f"{SPARKLE}edSignature")), data)
        self.assertEqual(int(code.get("length")), len(data))
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            self.assertEqual(set(z.namelist()), {"resources/server.code.gz", "resources/bun_version.txt", "resources/db/migrations/0000.sql"})
        self.assertEqual([p.name for p in self.site.rglob("*.zip")], [])
        # Each element starts its own line: the browser's reader skips one that touches the last.
        self.assertNotRegex((self.site / "server/appcast.xml").read_text(), r"</[^>]+><[^/]")

    def test_the_engine_feed_refuses_a_wrong_version_a_missing_part_and_a_large_archive(self):
        self.fake_engine("linux-x64", "0.0.215")
        with self.assertRaisesRegex(SystemExit, "server.code.gz: missing"):
            self.server("--target", "linux-x64", version="0.0.215")
        self.fake_code()
        with mock.patch.object(pu, "CODE_ARCHIVE_MAX", 10), self.assertRaisesRegex(SystemExit, "at most 10"):
            self.server("--target", "linux-x64", version="0.0.215")
        with self.assertRaisesRegex(SystemExit, "is version 0.0.215, not 0.0.216"):
            self.server("--target", "linux-x64")
        with mock.patch.object(pu, "ENGINE_ARCHIVE_MAX", 10), self.assertRaisesRegex(SystemExit, "at most 10"):
            self.server("--target", "linux-x64", version="0.0.215")
        second_bun = self.tmp / "engines/linux-x64/resources/bin/third_party/bun"
        second_bun.parent.mkdir()
        second_bun.write_bytes(b"bun")
        with self.assertRaisesRegex(SystemExit, "bun beside the program"):
            self.server("--target", "linux-x64", version="0.0.215")
        second_bun.unlink()
        (self.tmp / "engines/linux-x64/resources/db/migrations/0000.sql").unlink()
        (self.tmp / "engines/linux-x64/resources/db/migrations").rmdir()
        with self.assertRaisesRegex(SystemExit, "missing"):
            self.server("--target", "linux-x64", version="0.0.215")
        self.assertFalse((self.site / "server/appcast.xml").exists())

    @unittest.skipUnless(shutil.which("apt-ftparchive") and shutil.which("gpg"), "needs apt-utils and gpg")
    def test_apt_lists_the_deb_under_its_tag_and_serves_no_binary(self):
        home = self.tmp / "gnupg"
        run("aptkey", "--gnupghome", str(home))
        deb = self.tmp / "Sumo-159.0.8154.59.1-amd64.deb"
        pkg = self.tmp / "pkg"
        (pkg / "DEBIAN").mkdir(parents=True)
        (pkg / "DEBIAN" / "control").write_text(
            "Package: sumo\nVersion: 159.0.8154.59-1\nArchitecture: amd64\nMaintainer: t <t@example.org>\n"
            "Description: test\n")
        subprocess.run(["dpkg-deb", "--build", "--root-owner-group", str(pkg), str(deb)], check=True,
                       capture_output=True)
        image, zsync = self.fake_appimage()
        run("apt", "--gnupghome", str(home), "--site", str(self.site), "--deb", str(deb),
            "--appimage", str(image), *self.rel)
        packages = (self.site / "linux/apt/dists/stable/main/binary-amd64/Packages").read_text()
        self.assertIn(f"Filename: pool/v159.0.8154.59/{deb.name}", packages)
        self.assertFalse((self.site / "linux/apt/pool").exists())
        # A second product joins the list, in its own folder, and the first one stays; a newer build replaces only itself.
        live = self.tmp / "live"
        live.write_text(packages)
        for version in ("0.1.8", "0.1.9"):
            (pkg / "DEBIAN" / "control").write_text(
                f"Package: sumoserve\nVersion: {version}\nArchitecture: amd64\nMaintainer: t <t@example.org>\nDescription: test\n")
            other = self.tmp / f"SumoServe-{version}-amd64.deb"
            subprocess.run(["dpkg-deb", "--build", "--root-owner-group", str(pkg), str(other)], check=True, capture_output=True)
            run("apt", "--gnupghome", str(home), "--site", str(self.tmp / "both"), "--deb", str(other), "--others", str(live),
                "--pool", "serve", "--assets", str(self.tmp / "other-assets"), "--assets-url", f"https://example.org/download/v{version}/")
            both = (self.tmp / "both/linux/apt/dists/stable/main/binary-amd64/Packages").read_text()
            live.write_text(both)
        self.assertEqual(re.findall(r"^(?:Package|Version|Filename): (.+)$", both, re.M), [
            "sumo", "159.0.8154.59-1", f"pool/v159.0.8154.59/{deb.name}",
            "sumoserve", "0.1.9", "pool/serve/v0.1.9/SumoServe-0.1.9-amd64.deb"])
        self.assertEqual([p.name for p in self.site.rglob("*") if p.suffix in (".deb", ".AppImage")], [])
        self.assertTrue((self.assets / deb.name).exists() and (self.assets / image.name).exists())
        sums = (self.assets / "SHA256SUMS").read_text().splitlines()
        self.assertEqual(sorted(ln.split("  ")[1] for ln in sums), sorted([deb.name, image.name]))
        # The site's .zsync names the AppImage on GitHub; the rest of the file is unchanged.
        served = (self.site / "linux" / f"{pu.APPIMAGE_LATEST}.zsync").read_bytes()
        head, body = served.split(b"\n\n", 1)
        self.assertIn(f"URL: {self.url}{image.name}".encode(), head.splitlines())
        self.assertEqual(body, zsync.read_bytes().split(b"\n\n", 1)[1])

    def fake_appimage(self):
        image = self.tmp / "Sumo-159.0.8154.59.1-x86_64.AppImage"
        data = b"\x7fELF" + f"zsync|{pu.BASE_URL}linux/{pu.APPIMAGE_LATEST}.zsync".encode() + b"\0" * 4096
        image.write_bytes(data)
        zsync = image.with_name(image.name + ".zsync")
        zsync.write_bytes(
            f"zsync: 0.6.2\nFilename: {image.name}\nURL: {image.name}\nLength: {len(data)}\n"
            f"SHA-1: {hashlib.sha1(data).hexdigest()}\n\n".encode() + b"\x01\x02blocks")
        return image, zsync

    def test_filter_manifest_is_signed(self):
        lists = self.tmp / "lists"
        lists.mkdir()
        (lists / "sumo_filters.txt").write_text("||ads.example^\n")
        run("filters", "--key", str(self.key), "--site", str(self.site), "--lists", str(lists))
        manifest = (self.site / "filters" / "manifest.json").read_bytes()
        sig = (self.site / "filters" / "manifest.json.sig").read_text().strip()
        self.pub.verify(base64.b64decode(sig), manifest)
        entry = json.loads(manifest)["lists"][0]
        self.assertEqual(entry["sha256"], hashlib.sha256(b"||ads.example^\n").hexdigest())
        packed = (self.site / "filters" / "sumo_filters.txt.gz").read_bytes()
        self.assertEqual((entry["gz_sha256"], entry["gz_size"]), (hashlib.sha256(packed).hexdigest(), len(packed)))
        self.assertEqual(gzip.decompress(packed), b"||ads.example^\n")
        # The browser refuses a file whose last four bytes don't give the list's size.
        self.assertEqual(int.from_bytes(packed[-4:], "little"), entry["size"])

    def test_android_release_number_is_signed(self):
        run("android", "--key", str(self.key), "--site", str(self.site), "--version", "1.103.2")
        feed = (self.site / "android" / "latest.json").read_bytes()
        self.pub.verify(base64.b64decode((self.site / "android" / "latest.json.sig").read_text().strip()), feed)
        self.assertEqual(json.loads(feed), {"android_version": "1.103.2"})
        with self.assertRaises(SystemExit):
            run("android", "--key", str(self.key), "--site", str(self.site), "--version", "1.103.2-beta")

    def test_asset_goes_in_with_its_checksum(self):
        apk = self.tmp / "Sumo-android-1.0.0-arm64.apk"
        apk.write_bytes(b"PK" + bytes(4096))
        run("asset", "--assets", str(self.assets), "--file", str(apk))
        run("asset", "--assets", str(self.assets), "--file", str(apk))  # again: one line, not two
        self.assertEqual((self.assets / apk.name).read_bytes(), apk.read_bytes())
        sums = (self.assets / "SHA256SUMS").read_text().splitlines()
        self.assertEqual(sums, [f"{hashlib.sha256(apk.read_bytes()).hexdigest()}  {apk.name}"])

    def test_notices_catalog_is_signed_with_a_rising_serial(self):
        notices_key = self.tmp / "keys" / "notices.key"
        notices_pub = run("keygen", "--key", str(notices_key))
        catalog = self.tmp / "catalog.json"
        catalog.write_text(json.dumps({"serial": 5, "notices": [{"id": "sumo-160-1"}]}))
        out = self.site / "notices" / "catalog.json"
        serials = []
        with mock.patch.dict(os.environ, {"SUMO_NOTICES_PUBLIC_KEYS": "x," + notices_pub}):
            for _ in range(2):  # the same second: the second serial is still higher
                run("notices", "--key", str(notices_key), "--site", str(self.site), "--catalog", str(catalog))
                body = out.read_bytes()
                sig = (self.site / "notices" / "catalog.json.sig").read_text().strip()
                Ed25519PublicKey.from_public_bytes(base64.b64decode(notices_pub)).verify(
                    base64.b64decode(sig), body)
                parsed = json.loads(body)
                self.assertEqual(parsed["notices"], [{"id": "sumo-160-1"}])
                serials.append(parsed["serial"])
            self.assertGreater(serials[0], 1_700_000_000)  # the publish time, not the file's 5
            self.assertGreater(serials[1], serials[0])
            # A key the build does not pin (here the update key) is refused, and nothing changes.
            with self.assertRaises(SystemExit):
                run("notices", "--key", str(self.key), "--site", str(self.site), "--catalog", str(catalog))
            self.assertEqual(json.loads(out.read_bytes())["serial"], serials[1])

    def test_store_notes_are_plain_text_in_the_stores_limit(self):
        md = ("# Sumo 9.9\n\nFirst line\nwrapped on.\n\n## Private\n\n- **Shields** block ads,\n"
              "  every site.\n- `.onion` and [a link](https://example.org).\n")
        self.assertEqual(pu.notes_text(md),
                         "First line wrapped on.\n\nPrivate\n• Shields block ads, every site.\n"
                         "• .onion and a link.")
        self.assertEqual(pu.store_notes(md), pu.notes_text(md))
        self.assertEqual(pu.store_notes("# S\n\n## Release 2\n\n- New.\n\n## Release 1\n\n- Old.\n"), "• New.")
        real = pu.store_notes((pu.NOTES / f"{pu.feature_version()}.md").read_text())
        self.assertLessEqual(len(real), pu.STORE_NOTES_MAX)
        self.assertNotIn("**", real)
        self.assertNotIn("#", real)

if __name__ == "__main__":
    unittest.main()
