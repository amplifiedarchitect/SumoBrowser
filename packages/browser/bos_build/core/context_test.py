#!/usr/bin/env python3
"""Tests for Context app path resolution."""

import tempfile
import unittest
from pathlib import Path
from typing import cast
from unittest import mock

from . import context as context_mod
from .context import Context
from ..lib.testing import MockSumoRoot
from ..products.sumo.product import SUMO_AGENT_EXTENSION_ID
from .products import ProductDescriptor, get_product_descriptor


class GetAppPathTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.package = MockSumoRoot(Path(temp.name))

    def _context(self, **kwargs):
        return Context(root_dir=self.package.root, **kwargs)

    def test_resource_mode_defaults_to_published(self):
        ctx = self._context(
            chromium_src=Path("/nonexistent-src"),
            architecture="arm64",
            build_type="release",
        )

        self.assertEqual(ctx.resource_mode, "published")
        self.assertIsNone(ctx.prepared_resources)

    def test_source_identity_is_carried_without_mutating_it(self):
        prepared = Path("/tmp/prepared")
        ctx = self._context(
            chromium_src=Path("/nonexistent-src"),
            architecture="arm64",
            build_type="release",
            resource_mode="source",
            prepared_resources=prepared,
            source_sha="a" * 40,
        )

        self.assertEqual(ctx.resource_mode, "source")
        self.assertEqual(ctx.prepared_resources, prepared)
        self.assertEqual(ctx.source_sha, "a" * 40)

    def test_arch_build_ignores_stale_universal_app(self):
        # Regression: a leftover out/Default_universal app must never hijack
        # an arch-specific build's sign/package stages.
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src = Path(tmp)
            ctx = self._context(
                chromium_src=chromium_src,
                architecture="arm64",
                build_type="release",
            )

            stale_universal = (
                chromium_src
                / "out"
                / "Default_sumo_universal"
                / ctx.SUMO_APP_NAME
            )
            stale_universal.mkdir(parents=True)

            fresh_arm64 = chromium_src / ctx.out_dir / ctx.SUMO_APP_NAME
            fresh_arm64.mkdir(parents=True, exist_ok=True)

            self.assertEqual(ctx.get_app_path(), fresh_arm64)

    def test_universal_architecture_resolves_universal_out_dir(self):
        ctx = self._context(
            chromium_src=Path("/nonexistent-src"),
            architecture="universal",
            build_type="release",
        )

        expected = Path("/nonexistent-src") / ctx.out_dir / ctx.SUMO_APP_NAME
        self.assertTrue(str(ctx.out_dir).endswith("Default_sumo_universal"))
        self.assertEqual(ctx.get_app_path(), expected)

    def test_context_accepts_product_id(self):
        with (
            mock.patch.object(context_mod, "IS_MACOS", return_value=True),
            mock.patch.object(context_mod, "IS_WINDOWS", return_value=False),
        ):
            ctx = self._context(
                chromium_src=Path("/nonexistent-src"),
                architecture="arm64",
                build_type="release",
                product=cast(ProductDescriptor, "sumo"),
            )

            self.assertEqual(ctx.product.id, "sumo")
            self.assertEqual(ctx.out_dir, "out/Default_sumo_arm64")

    def test_context_accepts_product_id_string(self):
        ctx = self._context(
            chromium_src=Path("/nonexistent-src"),
            architecture="arm64",
            build_type="release",
            product="sumo",
        )

        self.assertEqual(ctx.build_type, "release")
        self.assertEqual(ctx.product.id, "sumo")

    def test_required_extensions_are_the_sumo_agent(self):
        for build_type in ("release", "debug"):
            with self.subTest(build_type=build_type):
                ctx = self._context(
                    chromium_src=Path("/nonexistent-src"),
                    architecture="arm64",
                    build_type=build_type,
                    product=get_product_descriptor("sumo"),
                )

                self.assertEqual(
                    ctx.required_extension_ids,
                    ((SUMO_AGENT_EXTENSION_ID, "Sumo agent"),),
                )


if __name__ == "__main__":
    unittest.main()
