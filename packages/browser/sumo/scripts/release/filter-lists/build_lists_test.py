#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""python3 build_lists_test.py: the list builder's own steps, no network."""
import datetime as dt
import unittest

import build_lists as b


class Preprocess(unittest.TestCase):
    def keeps(self, text):
        return b.preprocess(text, "test").split("\n")

    def test_branches(self):
        self.assertEqual(self.keeps("a\n!#if env_chromium\nb\n!#else\nc\n!#endif\nd"), ["a", "b", "d"])
        self.assertEqual(self.keeps("!#if env_firefox\nb\n!#else\nc\n!#endif"), ["c"])
        self.assertEqual(self.keeps("!#if !env_firefox\nb\n!#endif"), ["b"])

    def test_unknown_condition_keeps_both(self):
        self.assertEqual(self.keeps("!#if env_mobile\nb\n!#else\nc\n!#endif"), ["b", "c"])

    def test_nested_in_a_dropped_branch_stays_dropped(self):
        self.assertEqual(self.keeps("!#if env_firefox\n!#if env_chromium\nx\n!#else\ny\n!#endif\nz\n!#endif\nend"), ["end"])

    def test_unbalanced_is_refused(self):
        for text in ("!#if env_chromium\na", "a\n!#endif", "!#else"):
            with self.assertRaises(b.SourceError):
                b.preprocess(text, "test")


class Sources(unittest.TestCase):
    def test_only_https_from_known_hosts(self):
        b.check_url(b.EASYLIST)
        for url in ("http://easylist.to/easylist/easylist.txt", "https://easylist.to.example.com/x", "https://example.com/x",
                    "file:///etc/passwd"):
            with self.assertRaises(b.SourceError):
                b.check_url(url)

    def test_brave_scriptlets_only_in_braves_lists(self):
        text = "a.com##+js(brave-fix)\nb.com##+js(set, x, 1)"
        self.assertEqual(b.without_brave_scriptlets(text, "Brave Specific"), text)
        self.assertEqual(b.without_brave_scriptlets(text, "uBlock Origin Filters"), "b.com##+js(set, x, 1)")

    def test_easylist_age(self):
        now = dt.datetime(2026, 12, 21, 6, 0, tzinfo=dt.timezone.utc)
        _, days = b.easylist_age("! Title: EasyList\n! Last modified: 11 Jun 2026 18:00 UTC\n", now)
        self.assertAlmostEqual(days, 192.5)
        with self.assertRaises(b.SourceError):
            b.easylist_age("! Title: EasyList\n", now)


if __name__ == "__main__":
    unittest.main()
