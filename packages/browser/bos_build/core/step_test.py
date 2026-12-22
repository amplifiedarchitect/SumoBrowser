#!/usr/bin/env python3
"""Tests for the step registry."""

import unittest

from bos_build.core import step as step_mod
from bos_build.core.step import (
    Step,
    all_steps,
    phase_steps,
    step,
)


class RegistrationRulesTest(unittest.TestCase):
    def test_duplicate_name_raises(self):
        @step("duplicate_check", phase="setup")
        class First(Step):
            pass

        with self.assertRaisesRegex(
            ValueError, "Duplicate step name 'duplicate_check'"
        ):

            @step("duplicate_check", phase="setup")
            class Second(Step):
                pass

    def test_unknown_phase_raises(self):
        with self.assertRaisesRegex(ValueError, "Unknown phase 'deploy'"):
            step("deployer", phase="deploy")

    def test_registration_sets_metadata(self):
        try:

            @step(
                "temp_step_for_test",
                phase="prep",
                platforms=("linux",),
                env=("SOME_VAR",),
                optional=True,
            )
            class TempStep(Step):
                pass

            self.assertEqual(TempStep.name, "temp_step_for_test")
            self.assertEqual(TempStep.phase, "prep")
            self.assertEqual(TempStep.platforms, ("linux",))
            self.assertEqual(TempStep.env, ("SOME_VAR",))
            self.assertTrue(TempStep.optional)
            self.assertTrue(TempStep().applies_to("linux"))
            self.assertFalse(TempStep().applies_to("macos"))
        finally:
            step_mod._REGISTRY.pop("temp_step_for_test", None)


if __name__ == "__main__":
    unittest.main()
