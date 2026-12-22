#!/usr/bin/env python3
"""Sumo: Amplified Architect's private-first agentic browser.

Its identity, icons, strings and bundled agent extension are its own. Built
from source only: no downloaded server binaries, no extension CDN, no telemetry.
"""

from pathlib import Path

from ...core.products import LinuxProductIdentity, ProductDescriptor, WindowsProductIdentity
from ..server_binaries import ServerBundle, SignSpec

def _agent_extension_id() -> str:
    """Sumo's agent ID, or a contributor's developer key's (build_sumo_agent.sh writes it beside the CRX)."""
    from pathlib import Path
    dev = Path(__file__).resolve().parents[3] / "resources/binaries/sumo_agent/extension_id"
    return dev.read_text().strip() if dev.is_file() else "ecofhaglfmcenbodjofeljcmbjidndea"


SUMO_AGENT_EXTENSION_ID = _agent_extension_id()

SUMO_PRODUCT = ProductDescriptor.define(
    id="sumo",
    display_name="Sumo",
    # Sumo's own GUID: another browser's would make the two one app to Windows.
    windows_installer_guid="{3807372E-C28B-4808-BE47-AB1DA4565A2B}",
    summary="The private-first agentic browser",
    description="Sumo is a private, self-hosted agentic browser built on Chromium.",
    mac_bundle_domain="com.amplifiedarchitect",
    company="Amplified Architect",
    homepage_url="https://amplifiedarchitect.com/sumo",
    support_url="https://amplifiedarchitect.com/sumo",
    bugtracker_url="https://amplifiedarchitect.com/sumo",
    required_extensions=((SUMO_AGENT_EXTENSION_ID, "Sumo agent"),),
    windows=WindowsProductIdentity(
        app_user_model_id="AmplifiedArchitect.Sumo",  # no spaces in an AUMID
        installer_app_id="{3807372E-C28B-4808-BE47-AB1DA4565A2B}",
    ),
    server_bundle_ids=("sumo-server",),
    linux=LinuxProductIdentity(
        package_name="sumo",
        launcher_name="sumo",
        desktop_id="sumo.desktop",
        icon_name="sumo",
        lib_dir="/usr/lib/sumo",
        appimage_dir="/opt/sumo",
        apparmor_profile_name="sumo",
        metainfo_id="sumo.desktop",
        extensions_dir="sumo_extensions",
        # SumoLink and its Tor, and the Shields lists, next to the browser.
        extra_payload=(
            "SumoLink",
            "SumoTor",
            "sumo_filters.txt",
            "sumo_resources.json",
            "sumo_scriptlets.txt",
        ),
        # TODO(release): the support mailbox, once chosen.
        maintainer="Amplified Architect",
        developer_id="com.amplifiedarchitect",
        developer_name="Amplified Architect",
        project_license=(
            "AGPL-3.0-or-later and BSD-3-Clause and LGPL-2.1+ and Apache-2.0 and IJG "
            "and MIT and GPL-2.0+ and ISC and OpenSSL and (MPL-1.1 or GPL-2.0 or LGPL-2.0)"
        ),
    ),
    string_replacements=(
        (r"The Chromium Authors. All rights reserved.", "Amplified Architect. All rights reserved."),
        (r"Google LLC. All rights reserved.", "Amplified Architect. All rights reserved."),
        (r"The Chromium Authors", "Amplified Architect"),
        (r"Google Chrome", "Sumo"),
        (r"(Google)(?! Play)", "Sumo"),
        (r"Chromium", "Sumo"),
        (r"Chrome", "Sumo"),
    ),
)

# Sumo's agent server, built from source (build_sumo_agent.sh --server) for each OS.
SUMO_SERVER_BUNDLE = ServerBundle(
    id="sumo-server",
    name="Sumo Server",
    product_ids=("sumo",),
    chromium_output_root="SumoServer",
    local_resources_root=Path("resources/binaries/sumo_server"),
    chromium_resources_root=Path("chrome/browser/sumo/server/resources"),
    macos_bundle_resources_root=Path("Contents/Resources/SumoServer/default/resources"),
    windows_bundle_resources_root=Path("SumoServer/default/resources"),
    macos_binaries={
        "sumo_server": SignSpec("sumo_server", "runtime", "sumo-executable-entitlements.plist"),
        "bun": SignSpec("bun", "runtime", "sumo-executable-entitlements.plist"),
    },
    windows_binaries=("sumo_server.exe",),
    source_builder="bun",
    source_component="server",
    runtime_binary_name="sumo_server",
)
