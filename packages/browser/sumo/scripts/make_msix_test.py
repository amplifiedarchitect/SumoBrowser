#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""python3 make_msix_test.py: the Store package's manifest starts Sumo with the computer the way the browser's
own code does (a Store app may only start through its package's startup task). No build and no Windows needed."""
import importlib.util
import os
import re
import unittest
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
OVERLAY = os.path.join(HERE, "../overlay/chrome/browser")
NS = {"f": "http://schemas.microsoft.com/appx/manifest/foundation/windows10",
      "desktop": "http://schemas.microsoft.com/appx/manifest/desktop/windows10"}
UAP10 = "{http://schemas.microsoft.com/appx/manifest/uap/windows10/10}"


def load():
    spec = importlib.util.spec_from_file_location("make_msix", os.path.join(HERE, "make-msix.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def source(name):
    with open(os.path.join(OVERLAY, name), encoding="utf-8") as f:
        return f.read()


class StartupTask(unittest.TestCase):
    def setUp(self):
        xml = load().manifest("Test.Sumo", "CN=Test", "Test", "1.2.3.0", "1.2.3.4")
        self.package = ET.fromstring(xml.encode())
        self.extensions = [e for e in self.package.iter("{%s}Extension" % NS["desktop"])
                           if e.get("Category") == "windows.startupTask"]

    def test_one_task_off_until_sumo_asks(self):
        self.assertEqual(len(self.extensions), 1)
        task = self.extensions[0].find("desktop:StartupTask", NS)
        self.assertEqual(task.get("Enabled"), "false")
        self.assertEqual(self.extensions[0].get("Executable"), "sumo.exe")

    def test_the_browser_asks_for_this_task(self):
        task = self.extensions[0].find("desktop:StartupTask", NS)
        self.assertIn('kTaskId[] = L"%s";' % task.get("TaskId"), source("sumo_store/sumo_store.cc"))

    def test_it_starts_in_the_tray_as_the_run_entry_does(self):
        tray = re.search(r'kStartInTraySwitch\[\]\s*=\s*"([^"]+)"',
                         source("sumo_link/sumo_link_prefs.h") + source("sumo_link/sumo_link_manager.h")).group(1)
        self.assertEqual(self.extensions[0].get(UAP10 + "Parameters"), "--no-startup-window --" + tray)

    def test_windows_reads_the_parameters(self):
        self.assertIn("uap10", self.package.get("IgnorableNamespaces").split())


if __name__ == "__main__":
    unittest.main()
