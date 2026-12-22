#!/usr/bin/env python3
"""The product registry holds Sumo alone, with its server bundle."""

import unittest

from ..core.products import get_product_descriptor
from . import DEFAULT_PRODUCT_ID, PRODUCTS, SERVER_BUNDLES
from .server_binaries import all_server_bundles, server_bundles_for_product


class SumoProductTest(unittest.TestCase):
    def test_sumo_is_the_one_product(self):
        self.assertEqual(list(PRODUCTS), ["sumo"])
        self.assertEqual(DEFAULT_PRODUCT_ID, "sumo")
        self.assertEqual(get_product_descriptor(None).display_name, "Sumo")
        with self.assertRaises(ValueError):
            get_product_descriptor("other")

    def test_server_bundle_ships_inside_the_browser(self):
        bundles = all_server_bundles()
        self.assertEqual([bundle.id for bundle in bundles], ["sumo-server"])
        self.assertEqual(server_bundles_for_product("sumo"), bundles)
        self.assertEqual(SERVER_BUNDLES, ())


if __name__ == "__main__":
    unittest.main()
