# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""build_tree.py: what the packaging scripts need to know about a finished build."""
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent


def layout():
    """The Chromium tree, the workspace and the build disk, as sumo-paths.sh has them."""
    out = subprocess.run(["bash", "-c", f'source "{HERE}/sumo-paths.sh" >/dev/null; '
                          'printf "%s\\n%s\\n%s\\n" "$CHROMIUM_SRC" "$SUMO" "$SUMO_BUILD"'],
                         capture_output=True, text=True, check=True).stdout.split("\n")
    return Path(out[0]), Path(out[1]), Path(out[2])


def chromium_version(src):
    text = (src / "chrome/VERSION").read_text()
    parts = {k: v for k, v in re.findall(r"^(MAJOR|MINOR|BUILD|PATCH)=(\d+)$", text, re.M)}
    return ".".join(parts[k] for k in ("MAJOR", "MINOR", "BUILD", "PATCH"))


def check_release(chromium, release):
    """The build wrote the release into chrome/VERSION's MINOR, and the browser reports it: a package named for
    another release would never match what About and the updates say."""
    if chromium.split(".")[1] != str(release):
        raise SystemExit(f"the tree is {chromium}, not release {release} (SUMO_RELEASE)")
