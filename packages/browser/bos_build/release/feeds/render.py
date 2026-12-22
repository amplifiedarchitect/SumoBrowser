#!/usr/bin/env python3
"""The browser update feed: a complete single-item Sparkle appcast
from explicit inputs (sumo/scripts/release/publish_update.py writes Sumo's).
No filesystem or network I/O.
"""

import textwrap
from datetime import datetime
from typing import Dict

from ...core.products import get_product_descriptor
from .spec import FeedSpec

BROWSER_APPCAST_TEMPLATE = """<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>{title}</title>
    <link>{link}</link>
    <description>Most recent changes with links to updates.</description>
    <language>en</language>

{item}

  </channel>
</rss>
"""


def _format_pub_date(build_date: str) -> str:
    try:
        dt = datetime.fromisoformat(build_date.replace("Z", "+00:00"))
        return dt.strftime("%a, %d %b %Y %H:%M:%S %z")
    except Exception:
        return build_date


def render_browser_appcast(
    spec: FeedSpec,
    artifact: Dict,
    version: str,
    sparkle_version: str,
    build_date: str,
    release_notes_html: str = "",
) -> str:
    """Render a complete single-item Sparkle browser appcast.

    sparkle_version comes from release.json (stamped at build time) and the
    enclosure signature from the artifact metadata — both are what shipped
    clients verify, so absence is a hard error, not a warning.

    release_notes_html (Sumo): the release's notes as an HTML fragment, shown by
    Sparkle's update dialog on macOS as HTML, so it goes in as CDATA. Empty keeps
    the empty plain-text description.
    """
    if "]]>" in release_notes_html:
        raise ValueError(f"{spec.key}: release notes contain ']]>'")
    if not sparkle_version:
        raise ValueError(
            f"{spec.key}: release metadata is missing sparkle_version "
            "(release predates the update-feed epoch?)"
        )
    if not artifact.get("sparkle_signature"):
        raise ValueError(
            f"{spec.key}: artifact {artifact.get('filename', '?')} is missing "
            "sparkle_signature — re-sign and re-upload before publishing"
        )

    length = artifact.get("sparkle_length", artifact.get("size", 0))
    if not length:
        raise ValueError(
            f"{spec.key}: artifact {artifact.get('filename', '?')} has no "
            "sparkle_length/size — refusing to ship length=\"0\" to clients"
        )

    product = get_product_descriptor(spec.product)
    os_attr = '\n    sparkle:os="windows"' if spec.platform == "win" else ""
    footer = (
        ""
        if spec.platform == "win"
        else "\n  <sparkle:minimumSystemVersion>10.15</sparkle:minimumSystemVersion>"
    )
    enclosure = f"""<enclosure
    url="{artifact['url']}"{os_attr}
    sparkle:edSignature="{artifact['sparkle_signature']}"
    length="{length}"
    type="application/octet-stream" />"""

    description = (
        f"<description><![CDATA[\n{release_notes_html}\n]]></description>"
        if release_notes_html
        else '<description sparkle:format="plain-text">\n  </description>'
    )
    item = f"""<item>
  <title>{product.display_name} - {version}</title>
  {description}
  <sparkle:version>{sparkle_version}</sparkle:version>
  <sparkle:shortVersionString>{version}</sparkle:shortVersionString>
  <pubDate>{_format_pub_date(build_date)}</pubDate>
  <link>{product.homepage_url}</link>
  {enclosure}{footer}
</item>"""

    return BROWSER_APPCAST_TEMPLATE.format(
        title=spec.title,
        link=spec.link,
        item=textwrap.indent(item, "    "),
    )
