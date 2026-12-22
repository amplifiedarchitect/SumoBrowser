#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""package-linux.py — Sumo's Linux packages from a finished build (build-linux.sh):
an AppImage and a .deb, made by the build library's Linux packaging (bos_build/steps/package/
linux_packaging) with Sumo's product identity. The payload is Chromium's runtime plus
what the product lists (sumo_extensions, SumoServer, SumoLink, SumoTor, the Shields
lists); a missing part fails the package.

Names carry the feed version (publish_update.py feed_version): Sumo-<feed version>-x86_64.AppImage and
Sumo-<feed version>-amd64.deb, e.g. 160.6.8195.35.6 for release 6 on Chromium 160.0.8195.35.

The packages are made on the Linux build disk ($SUMO_BUILD/linux-dist): the pipeline checks
every file's mode (chrome_sandbox setuid, executables), which a Windows drive cannot keep;
the finished files are then copied to --dist.

Usage: package-linux.py [--out-dir out/Linux160] [--release N] [--dist DIR]
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PACKAGE_ROOT = HERE.parents[1]  # packages/browser: bos_build, resources
sys.path.insert(0, str(PACKAGE_ROOT))

from bos_build.core.products import get_product_descriptor  # noqa: E402
from bos_build.steps.package.linux_packaging.pipeline import build_linux_artifacts  # noqa: E402

# Updates of an official build: apt reads Sumo's repository, the AppImage
# updates itself by zsync. Builds from the source carry neither.
UPDATE_BASE = "https://amplifiedarchitect.com/sumo/linux/"
APT_SOURCES = (
    "Types: deb\n"
    f"URIs: {UPDATE_BASE}apt\n"
    "Suites: stable\n"
    "Components: main\n"
    "Architectures: amd64\n"
    "Signed-By: /usr/share/keyrings/sumo-archive-keyring.gpg\n")
APPIMAGE_LATEST = "Sumo-latest-x86_64.AppImage"


def layout():
    out = subprocess.run(["bash", "-c", f'source "{HERE}/sumo-paths.sh" >/dev/null; '
                          'printf "%s\\n%s\\n%s\\n" "$CHROMIUM_SRC" "$SUMO" "$SUMO_BUILD"'],
                         capture_output=True, text=True, check=True).stdout.split("\n")
    return Path(out[0]), Path(out[1]), Path(out[2])


def chromium_version(src):
    text = (src / "chrome/VERSION").read_text()
    parts = {k: v for k, v in re.findall(r"^(MAJOR|MINOR|BUILD|PATCH)=(\d+)$", text, re.M)}
    return ".".join(parts[k] for k in ("MAJOR", "MINOR", "BUILD", "PATCH"))


class _Registry:
    def __init__(self):
        self.items = {}

    def add(self, name, path):
        self.items[name] = Path(path)


class SumoLinuxContext:
    """What the Linux packaging reads from bos_build's Context, for Sumo."""

    def __init__(self, src, out_dir, version, dist):
        self.product = get_product_descriptor("sumo")
        self.architecture = "x64"
        self.chromium_src = src
        self.out_dir = out_dir
        self.root_dir = PACKAGE_ROOT
        self.artifact_registry = _Registry()
        self._version = version
        self._dist = dist

    @property
    def SUMO_APP_NAME(self):  # noqa: N802 — the name the packaging reads
        return self.product.linux.launcher_name

    def get_dist_dir(self):
        return self._dist

    def get_sumo_chromium_version(self):
        return self._version

    def get_artifact_name(self, kind):
        suffix = {"appimage": "x86_64.AppImage", "deb": "amd64.deb"}[kind]
        return f"Sumo-{self._version}-{suffix}"


def main():
    src, sumo, build_disk = layout()
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    major = chromium_version(src).split(".")[0]
    ap.add_argument("--out-dir", default=f"out/Linux{major}", help="out dir, relative to the Chromium tree")
    ap.add_argument("--release", type=int, default=int(os.environ.get("SUMO_RELEASE", "1")))
    ap.add_argument("--dist", default=str(sumo / "build" / "linux"))
    ap.add_argument("--official", action="store_true", default=os.environ.get("SUMO_OFFICIAL") == "1",
                    help="carry the update channels: apt key + source in the .deb, zsync info in the AppImage")
    ap.add_argument("--apt-gnupghome", default=os.environ.get("SUMO_APT_GNUPGHOME",
                                                              str(sumo / "sigs" / "sumo-apt-gnupg")))
    a = ap.parse_args()
    chromium = chromium_version(src)
    # build-linux.sh wrote the release into chrome/VERSION's MINOR, and the browser reports it: a package named
    # for another release would never match what About and the updates say.
    if a.official and chromium.split(".")[1] != str(a.release):
        sys.exit(f"package-linux: the tree is {chromium}, not release {a.release} (SUMO_RELEASE)")
    version = f"{chromium}.{a.release}"
    work = build_disk / "linux-dist"
    ctx = SumoLinuxContext(src, a.out_dir, version, work)
    if a.official:
        work.mkdir(parents=True, exist_ok=True)
        keyring = work / "sumo-archive-keyring.gpg"
        public = subprocess.run(["gpg", "--homedir", a.apt_gnupghome, "--batch", "--export"],
                                check=True, capture_output=True).stdout
        if not public:
            sys.exit(f"package-linux: no apt key in {a.apt_gnupghome} (publish_update.py aptkey)")
        keyring.write_bytes(public)
        ctx.apt_keyring = keyring
        ctx.apt_sources = APT_SOURCES
        ctx.appimage_update_information = f"zsync|{UPDATE_BASE}{APPIMAGE_LATEST}.zsync"
    pair = build_linux_artifacts(ctx)
    dist = Path(a.dist)
    dist.mkdir(parents=True, exist_ok=True)
    zsync = pair.appimage.with_name(pair.appimage.name + ".zsync")
    for path in (pair.appimage, pair.deb, *([zsync] if zsync.is_file() else [])):
        final = dist / path.name
        shutil.copyfile(path, final)
        path.unlink()
        print(f"package ({final.stat().st_size // (1 << 20)} MB): {final}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
