#!/usr/bin/env python3
"""Tests for the notary step."""

import subprocess
import unittest
from pathlib import Path
from unittest import mock

from . import notarization

KEYCHAIN = Path("/tmp/sumo.keychain-db")
LOGIN = ["--keychain-profile", "notarytool-profile", "--keychain", str(KEYCHAIN)]


def _notarize(verdict: str, returncode: int = 0):
    calls = []

    def run(cmd, check=True):
        calls.append(cmd)
        return subprocess.CompletedProcess(cmd, returncode, stdout=verdict)

    with mock.patch.object(notarization, "run_command", run):
        try:
            notarization.notarize(
                Path("/tmp/Sumo.zip"), Path("/tmp/Sumo.app"), [], KEYCHAIN
            )
            return calls, None
        except RuntimeError as error:
            return calls, error


class NotarizeTest(unittest.TestCase):
    def test_staples_the_app_after_apple_accepts_the_upload(self):
        calls, error = _notarize("id: 1234\n  status: Accepted")

        self.assertIsNone(error)
        self.assertEqual(
            calls[0],
            ["xcrun", "notarytool", "submit", "/tmp/Sumo.zip", *LOGIN]
            + ["--wait", "--timeout", "2h"],
        )
        self.assertEqual(calls[1], ["xcrun", "stapler", "staple", "/tmp/Sumo.app"])
        self.assertEqual(calls[-1], ["spctl", "-a", "-vvv", "/tmp/Sumo.app"])

    def test_shows_apples_reasons_and_stops_when_it_refuses(self):
        calls, error = _notarize("id: 1234\n  status: Invalid")

        self.assertIn("Apple did not accept Sumo.app", str(error))
        self.assertEqual(calls[1:], [["xcrun", "notarytool", "log", "1234", *LOGIN]])

    def test_stops_when_the_upload_fails(self):
        calls, error = _notarize("", returncode=1)

        self.assertIsNotNone(error)
        self.assertEqual(len(calls), 1)


if __name__ == "__main__":
    unittest.main()
