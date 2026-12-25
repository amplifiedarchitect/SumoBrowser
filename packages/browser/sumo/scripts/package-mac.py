#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""package-mac.py: Sumo's disk image from a finished Mac build (build-mac.sh): signed with our Developer ID,
notarized by Apple, and ready to publish. Runs on the Mac.

The work is done on a copy of the app: the build's own stays as ninja left it. The name carries the feed version
(publish_update.py feed_version): Sumo-<feed version>-<arm64|x86_64>.dmg.

Usage: package-mac.py <x64|arm64> [--release N] [--dist DIR]
Environment: MACOS_CERTIFICATE_NAME, MACOS_KEYCHAIN_PATH and MACOS_KEYCHAIN_PASSWORD (the signing keychain, which also
holds the notary login); PROD_MACOS_PASSKEY_PROFILE_PATH for platform passkeys; SUMO_OFFICIAL=1 SUMO_RELEASE=<n>.
"""
import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
PACKAGE_ROOT = HERE.parents[1]  # packages/browser: bos_build, resources
sys.path.insert(0, str(PACKAGE_ROOT))

from bos_build.core.context import ArtifactRegistry  # noqa: E402
from bos_build.core.products import get_product_descriptor  # noqa: E402
from bos_build.lib.env import EnvConfig  # noqa: E402
from bos_build.steps.package.macos import MacOSPackageModule  # noqa: E402
from bos_build.steps.sign.macos import MacOSSignModule  # noqa: E402
from build_tree import check_release, chromium_version, layout  # noqa: E402

FEED_ARCH = {"x64": "x86_64", "arm64": "arm64"}  # the names in Sumo's update feeds


class SumoMacContext:
    """What the Mac signing and packaging read from bos_build's Context, for Sumo."""

    build_type = "release"

    def __init__(self, src, arch, chromium, release, dist):
        self.product = get_product_descriptor("sumo")
        self.architecture = arch
        self.chromium_src = src
        self.root_dir = PACKAGE_ROOT
        self.env = EnvConfig()
        self.artifact_registry = ArtifactRegistry()
        self.sumo_chromium_version = chromium
        self._feed_version = f"{chromium}.{release}"
        self._dist = dist

    def get_app_path(self):
        return self._dist / f"{self.product.app_base_name}.app"

    def get_dist_dir(self):
        return self._dist

    def get_notarization_zip(self):
        return self._dist / "notarize.zip"

    def get_entitlements_dir(self):
        return PACKAGE_ROOT / "resources/entitlements"

    def get_dmg_assets_dir(self):
        return PACKAGE_ROOT / "resources/sumo/dmg-assets"

    def get_pkg_dmg_path(self):
        return self.chromium_src / "chrome/installer/mac/pkg-dmg"

    def get_sparkle_version(self):
        return self._feed_version

    def get_semantic_version(self):
        # Installed web apps find the browser's framework by this version: it stays Chromium's.
        return self.sumo_chromium_version

    def get_artifact_name(self, kind):
        return f"Sumo-{self._feed_version}-{FEED_ARCH[self.architecture]}.{kind}"


def main():
    src, _, build_disk = layout()
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("arch", choices=FEED_ARCH)
    ap.add_argument("--release", type=int, default=int(os.environ.get("SUMO_RELEASE", "1")))
    ap.add_argument("--dist", type=Path, default=build_disk / "mac-dist.noindex")
    a = ap.parse_args()
    chromium = chromium_version(src)
    if os.environ.get("SUMO_OFFICIAL") == "1":
        check_release(chromium, a.release)

    ctx = SumoMacContext(src, a.arch, chromium, a.release, a.dist / a.arch)
    app = ctx.get_app_path()
    shutil.rmtree(app, ignore_errors=True)
    app.parent.mkdir(parents=True, exist_ok=True)
    built = src / f"out/Mac{chromium.split('.')[0]}-{a.arch}" / app.name
    subprocess.run(["cp", "-Rc", str(built), str(app)], check=True)  # an APFS clone: no second copy on the disk

    for step in (MacOSSignModule(), MacOSPackageModule()):
        step.preflight(ctx)
        step.validate(ctx)
        step.execute(ctx)
    shutil.rmtree(app)
    print(f"package: {ctx.artifact_registry.get('dmg')}")


if __name__ == "__main__":
    main()
