#!/usr/bin/env python3
"""The browser appcast Sumo publishes (Windows and macOS)."""

import unittest

from .render import render_browser_appcast
from .spec import FeedSpec

ARTIFACT = {
    "url": "https://example.test/Sumo-1.exe",
    "filename": "Sumo-1.exe",
    "sparkle_signature": "c2ln",
    "sparkle_length": 42,
}


def spec(platform: str) -> FeedSpec:
    return FeedSpec(key="appcast.xml", kind="browser", product="sumo",
                    channel="prod", title="Sumo", link="https://example.test/",
                    platform=platform)


class RenderBrowserAppcastTest(unittest.TestCase):
    def test_windows_feed(self):
        xml = render_browser_appcast(spec("win"), ARTIFACT, "160.5", "160.5",
                                     "2026-12-20T12:00:00+00:00", "<p>Fixes</p>")
        self.assertIn('sparkle:os="windows"', xml)
        self.assertIn('sparkle:edSignature="c2ln"', xml)
        self.assertIn('length="42"', xml)
        self.assertRegex(xml, r"<!\[CDATA\[\s*<p>Fixes</p>\s*\]\]>")
        self.assertIn("<link>https://amplifiedarchitect.com/sumo</link>", xml)
        self.assertIn("<sparkle:version>160.5</sparkle:version>", xml)
        self.assertNotIn("minimumSystemVersion", xml)

    def test_mac_feed(self):
        xml = render_browser_appcast(spec("macos"), ARTIFACT, "160.5", "160.5",
                                     "2026-12-20T12:00:00+00:00")
        self.assertIn("<sparkle:minimumSystemVersion>10.15", xml)
        self.assertIn('sparkle:format="plain-text"', xml)

    def test_refuses_unsigned_or_empty(self):
        for broken in ({**ARTIFACT, "sparkle_signature": ""},
                       {**ARTIFACT, "sparkle_length": 0}):
            with self.assertRaises(ValueError):
                render_browser_appcast(spec("win"), broken, "1", "1", "")
        with self.assertRaises(ValueError):
            render_browser_appcast(spec("win"), ARTIFACT, "1", "", "")
        with self.assertRaises(ValueError):
            render_browser_appcast(spec("win"), ARTIFACT, "1", "1", "", "]]>")


if __name__ == "__main__":
    unittest.main()
