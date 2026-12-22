#!/usr/bin/env python3
"""Tests for macOS app signing discovery."""

import os
import plistlib
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import cast
from unittest import mock

import yaml

from ...core.context import Context
from ...lib.testing import MockSumoRoot
from ...core.products import get_product_descriptor
from ...lib.notarization import NOTARYTOOL_WAIT_TIMEOUT
from . import macos as macos_module
from .macos import (
    SERVER_RESOURCES_SOURCE_REL,
    MacOSSignModule,
    check_environment,
    find_components_to_sign,
    notarize_app,
    sign_component,
    unlock_keychain,
    verify_server_resources_bundle,
    verify_signature,
)


def _write_exec(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n")
    path.chmod(path.stat().st_mode | 0o755)


def _write_file(path: Path, content: str = "data\n") -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)


def _env(**values):
    env = type("Env", (), {})()
    for name, value in values.items():
        setattr(env, name, value)
    return env


class MacOSSignDiscoveryTest(unittest.TestCase):
    def test_discovers_registered_server_binaries_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_path = Path(tmp) / "Sumo.app"
            server_bin = (
                app_path
                / "Contents"
                / "Resources"
                / "SumoServer"
                / "default"
                / "resources"
                / "bin"
            )
            _write_exec(server_bin / "sumo_server")
            _write_exec(server_bin / "bun")
            _write_exec(server_bin / "third_party" / "rg")
            _write_exec(server_bin / "not-registered")

            executables = set(find_components_to_sign(app_path)["executables"])

            self.assertIn(server_bin / "sumo_server", executables)
            self.assertIn(server_bin / "bun", executables)
            self.assertNotIn(server_bin / "third_party" / "rg", executables)
            self.assertNotIn(server_bin / "not-registered", executables)

    def test_discovers_sumo_helpers_in_framework_resources(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_path = Path(tmp) / "Sumo.app"
            resources = (
                app_path
                / "Contents"
                / "Frameworks"
                / "Sumo Framework.framework"
                / "Resources"
            )
            macho = b"\xcf\xfa\xed\xfe" + b"\0" * 28
            for rel in ("SumoTor/tor", "SumoTor/lyrebird", "SumoLink/sumo-link"):
                (resources / rel).parent.mkdir(parents=True, exist_ok=True)
                (resources / rel).write_bytes(macho)
            (resources / "SumoTor/libevent-2.1.7.dylib").write_bytes(macho)
            _write_exec(resources / "SumoTor" / "geoip")  # data, even with +x
            _write_file(resources / "SumoTor" / "SUMO_TOR_VERSION")

            found = find_components_to_sign(app_path)
            executables = set(found["executables"])

            self.assertEqual(
                {
                    resources / "SumoTor" / "tor",
                    resources / "SumoTor" / "lyrebird",
                    resources / "SumoLink" / "sumo-link",
                },
                executables,
            )
            self.assertIn(
                resources / "SumoTor" / "libevent-2.1.7.dylib", found["dylibs"]
            )


class VerifyServerResourcesBundleTest(unittest.TestCase):
    def _setup(self, tmp: str) -> tuple[Path, Path, Path, Path]:
        chromium_src = Path(tmp) / "src"
        app_path = Path(tmp) / "out" / "Sumo.app"
        source_root = chromium_src / "chrome" / "browser" / "sumo" / "server" / "resources"
        bundle_root = (
            app_path
            / "Contents"
            / "Resources"
            / "SumoServer"
            / "default"
            / "resources"
        )
        return chromium_src, app_path, source_root, bundle_root

    def test_reports_files_missing_from_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src, app_path, source_root, bundle_root = self._setup(tmp)
            _write_exec(source_root / "bin" / "sumo_server")
            _write_exec(source_root / "bin" / "third_party" / "rg")
            _write_exec(bundle_root / "bin" / "sumo_server")

            problems = verify_server_resources_bundle(app_path, chromium_src, "sumo")

            self.assertEqual(len(problems), 1)
            self.assertIn("bin/third_party/rg", problems[0])

    def test_reports_lost_executable_bit(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src, app_path, source_root, bundle_root = self._setup(tmp)
            _write_exec(source_root / "bin" / "third_party" / "claude")
            _write_file(bundle_root / "bin" / "third_party" / "claude", "#!/bin/sh\n")

            problems = verify_server_resources_bundle(app_path, chromium_src, "sumo")

            self.assertEqual(len(problems), 1)
            self.assertIn("bin/third_party/claude", problems[0])
            self.assertIn("executable", problems[0])

    def test_passes_when_bundle_matches_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src, app_path, source_root, bundle_root = self._setup(tmp)
            _write_exec(source_root / "bin" / "sumo_server")
            _write_exec(source_root / "bin" / "third_party" / "rg")
            _write_file(source_root / "db" / "migrations" / "0000_init.sql")
            _write_exec(bundle_root / "bin" / "sumo_server")
            _write_exec(bundle_root / "bin" / "third_party" / "rg")
            _write_file(bundle_root / "db" / "migrations" / "0000_init.sql")

            self.assertEqual(
                verify_server_resources_bundle(app_path, chromium_src, "sumo"), []
            )

    def test_skips_when_source_dir_absent(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src, app_path, _, bundle_root = self._setup(tmp)
            _write_exec(bundle_root / "bin" / "sumo_server")

            self.assertEqual(
                verify_server_resources_bundle(app_path, chromium_src, "sumo"), []
            )

    def test_bundle_only_extras_are_not_failures(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src, app_path, source_root, bundle_root = self._setup(tmp)
            _write_exec(source_root / "bin" / "sumo_server")
            _write_exec(bundle_root / "bin" / "sumo_server")
            _write_exec(bundle_root / "bin" / "third_party" / "lima" / "limactl")

            self.assertEqual(
                verify_server_resources_bundle(app_path, chromium_src, "sumo"), []
            )

    def test_junk_files_in_source_are_ignored(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src, app_path, source_root, bundle_root = self._setup(tmp)
            _write_exec(source_root / "bin" / "sumo_server")
            _write_file(source_root / "bin" / ".DS_Store", "junk")
            _write_exec(bundle_root / "bin" / "sumo_server")

            self.assertEqual(
                verify_server_resources_bundle(app_path, chromium_src, "sumo"), []
            )

    def test_source_rel_matches_copy_resources_destination(self):
        # The guard reads the staging dir that copy_resources.yaml writes; if
        # that destination moves, the guard must not silently degrade to the
        # skip branch.
        config_path = (
            Path(__file__).resolve().parents[2] / "config" / "copy_resources.yaml"
        )
        config = yaml.safe_load(config_path.read_text())
        destinations = {
            op["destination"]
            for op in config["copy_operations"]
            if op["name"].startswith("Sumo Server Resources")
        }

        self.assertEqual(destinations, {SERVER_RESOURCES_SOURCE_REL.as_posix()})


class SignModuleGuardWiringTest(unittest.TestCase):
    def test_module_guard_raises_on_stale_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src = Path(tmp) / "src"
            app_path = Path(tmp) / "out" / "Sumo.app"
            source_root = (
                chromium_src
                / "chrome"
                / "browser"
                / "sumo"
                / "server"
                / "resources"
            )
            _write_exec(source_root / "bin" / "third_party" / "rg")

            package = MockSumoRoot(
                Path(tmp) / "patches", chromium_version="158.0.8127.18"
            ).with_patch_store()
            ctx = Context(
                patch_root=package.root,
                chromium_src=chromium_src,
                architecture="arm64",
                build_type="release",
            )

            with self.assertRaises(RuntimeError) as raised:
                MacOSSignModule()._verify_server_resources(app_path, ctx)

            self.assertIn("bin/third_party/rg", str(raised.exception))

    def test_module_guard_accepts_matching_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            chromium_src = Path(tmp) / "src"
            app_path = Path(tmp) / "out" / "Sumo.app"
            source_root = (
                chromium_src
                / "chrome"
                / "browser"
                / "sumo"
                / "server"
                / "resources"
            )
            bundle_root = (
                app_path
                / "Contents"
                / "Resources"
                / "SumoServer"
                / "default"
                / "resources"
            )
            _write_exec(source_root / "bin" / "third_party" / "rg")
            _write_exec(bundle_root / "bin" / "third_party" / "rg")

            package = MockSumoRoot(
                Path(tmp) / "patches", chromium_version="158.0.8127.18"
            ).with_patch_store()
            ctx = Context(
                patch_root=package.root,
                chromium_src=chromium_src,
                architecture="arm64",
                build_type="release",
            )

            MacOSSignModule()._verify_server_resources(app_path, ctx)


class MacOSKeychainSelectionTest(unittest.TestCase):
    def test_unlock_keychain_uses_configured_keychain(self):
        with tempfile.TemporaryDirectory() as tmp:
            keychain = Path(tmp) / "ci.keychain-db"
            keychain.write_text("keychain")
            calls = []
            env = _env(
                macos_keychain_path=str(keychain),
                macos_keychain_password="password",
            )

            with mock.patch.object(
                macos_module, "run_command", _fake_run_command(calls)
            ):
                unlock_keychain(env)

            self.assertEqual(
                calls[0],
                ["security", "unlock-keychain", "-p", "password", str(keychain)],
            )
            self.assertEqual(calls[1][-1], str(keychain))

    def test_unlock_keychain_requires_existing_configured_keychain(self):
        env = _env(
            macos_keychain_path="/tmp/missing-sumo-ci.keychain-db",
            macos_keychain_password="password",
        )

        with self.assertRaisesRegex(RuntimeError, "Configured keychain not found"):
            unlock_keychain(env)

    def test_check_environment_exposes_configured_keychain(self):
        env = _env(
            macos_certificate_name="Developer ID Application",
            macos_notarization_apple_id="dev@example.com",
            macos_notarization_team_id="TEAMID1234",
            macos_notarization_password="notary-password",
            macos_keychain_path="/tmp/sumo-ci.keychain-db",
        )

        ok, values = check_environment(env)

        self.assertTrue(ok)
        self.assertEqual(values["keychain_path"], "/tmp/sumo-ci.keychain-db")
        self.assertEqual(values["keychain_profile"], "notarytool-profile")

    def test_sign_component_passes_fingerprint_and_keychain_to_codesign(self):
        with tempfile.TemporaryDirectory() as tmp:
            component = Path(tmp) / "tool"
            component.write_bytes(b"not-macho")
            keychain = Path(tmp) / "ci.keychain-db"
            fingerprint = "0123456789abcdef0123456789abcdef01234567"
            calls = []

            with (
                mock.patch.object(
                    macos_module, "_run_probe", _fake_probe([], set(), macho=False)
                ),
                mock.patch.object(
                    macos_module, "run_command", _fake_run_command(calls)
                ),
            ):
                ok = sign_component(component, fingerprint, keychain_path=keychain)

            self.assertTrue(ok)
            self.assertEqual(calls[0][calls[0].index("--sign") + 1], fingerprint)
            self.assertIn("--keychain", calls[0])
            self.assertEqual(calls[0][calls[0].index("--keychain") + 1], str(keychain))

    def test_notarize_app_uses_configured_keychain_for_profile(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_path = Path(tmp) / "Sumo.app"
            app_path.mkdir()
            keychain = Path(tmp) / "ci.keychain-db"
            calls = []

            def run(cmd, cwd=None, check=True):
                calls.append(cmd)
                if cmd[0] == "ditto":
                    Path(cmd[-1]).write_text("zip")
                if cmd[:3] == ["xcrun", "notarytool", "submit"]:
                    return _completed(cmd, stdout="status: Accepted\n")
                return _completed(cmd)

            env_vars = {
                "apple_id": "dev@example.com",
                "team_id": "TEAMID1234",
                "notarization_pwd": "notary-password",
                "keychain_profile": "notarytool-profile",
            }

            with mock.patch.object(macos_module, "run_command", run):
                self.assertTrue(
                    notarize_app(app_path, Path(tmp), env_vars, keychain_path=keychain)
                )

            store = next(c for c in calls if c[:3] == ["xcrun", "notarytool", "store-credentials"])
            submit = next(c for c in calls if c[:3] == ["xcrun", "notarytool", "submit"])
            for cmd in (store, submit):
                self.assertIn("--keychain", cmd)
                self.assertEqual(cmd[cmd.index("--keychain") + 1], str(keychain))
            self.assertEqual(
                submit[submit.index("--timeout") + 1],
                NOTARYTOOL_WAIT_TIMEOUT,
            )

    def test_notarize_app_bounds_direct_credentials_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_path = Path(tmp) / "Sumo.app"
            app_path.mkdir()
            calls = []

            def run(cmd, cwd=None, check=True):
                calls.append(cmd)
                if cmd[0] == "ditto":
                    Path(cmd[-1]).write_text("zip")
                    return _completed(cmd)
                if cmd[:3] == ["xcrun", "notarytool", "store-credentials"]:
                    return _completed(cmd, returncode=1)
                if cmd[:3] == ["xcrun", "notarytool", "submit"]:
                    return _completed(cmd, stdout="status: Accepted\n")
                return _completed(cmd)

            env_vars = {
                "apple_id": "dev@example.com",
                "team_id": "TEAMID1234",
                "notarization_pwd": "notary-password",
                "keychain_profile": "notarytool-profile",
            }

            with mock.patch.object(macos_module, "run_command", run):
                self.assertTrue(notarize_app(app_path, Path(tmp), env_vars))

            submit = next(
                c for c in calls if c[:3] == ["xcrun", "notarytool", "submit"]
            )
            self.assertIn("--apple-id", submit)
            self.assertEqual(
                submit[submit.index("--timeout") + 1],
                NOTARYTOOL_WAIT_TIMEOUT,
            )

    def test_notarize_app_requires_profile_storage_for_configured_keychain(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_path = Path(tmp) / "Sumo.app"
            app_path.mkdir()
            keychain = Path(tmp) / "ci.keychain-db"
            calls = []

            def run(cmd, cwd=None, check=True):
                calls.append(cmd)
                if cmd[0] == "ditto":
                    Path(cmd[-1]).write_text("zip")
                    return _completed(cmd)
                if cmd[:3] == ["xcrun", "notarytool", "store-credentials"]:
                    return _completed(cmd, returncode=1)
                raise AssertionError(f"unexpected command: {cmd}")

            env_vars = {
                "apple_id": "dev@example.com",
                "team_id": "TEAMID1234",
                "notarization_pwd": "notary-password",
                "keychain_profile": "notarytool-profile",
            }

            with mock.patch.object(macos_module, "run_command", run):
                self.assertFalse(
                    notarize_app(app_path, Path(tmp), env_vars, keychain_path=keychain)
                )

            self.assertFalse(
                any(c[:3] == ["xcrun", "notarytool", "submit"] for c in calls)
            )


def _completed(cmd, returncode=0, stdout=""):
    return subprocess.CompletedProcess(cmd, returncode, stdout=stdout, stderr="")


def _fake_probe(archs, plist_archs, macho=True):
    """Stub for macos._run_probe: lipo -archs and otool -l answers."""

    def probe(cmd):
        if cmd[:2] == ["lipo", "-archs"]:
            if not macho:
                return _completed(cmd, returncode=1)
            return _completed(cmd, stdout=" ".join(archs) + "\n")
        if cmd[0] == "otool":
            arch = cmd[2]
            section = "__info_plist" if arch in plist_archs else "__text"
            return _completed(cmd, stdout=f"Section\n  sectname {section}\n")
        raise AssertionError(f"unexpected probe command: {cmd}")

    return probe


def _fake_run_command(calls, fail_predicate=None):
    """Stub for macos.run_command: records calls, materializes lipo outputs."""

    def run(cmd, cwd=None, check=True):
        calls.append(cmd)
        if fail_predicate and fail_predicate(cmd):
            raise subprocess.CalledProcessError(1, cmd)
        if cmd[0] == "lipo" and "-output" in cmd:
            payload = b"signed-fat" if "-create" in cmd else b"thin"
            Path(cmd[cmd.index("-output") + 1]).write_bytes(payload)
        return _completed(cmd)

    return run


class SignComponentPerSliceTest(unittest.TestCase):
    """Fat binaries whose slices disagree on an embedded Info.plist must be
    signed slice-by-slice: codesign on the fat file binds the file-level
    Info.plist into every slice's CodeDirectory, which the plist-less slice
    can never satisfy (Apple notarization rejects it)."""

    def _make_component(self, tmp):
        component = Path(tmp) / "tool"
        component.write_bytes(b"original-fat")
        component.chmod(0o755)
        return component

    def test_asymmetric_fat_signs_each_slice_and_reassembles(self):
        with tempfile.TemporaryDirectory() as tmp:
            component = self._make_component(tmp)
            calls = []
            with (
                mock.patch.object(
                    macos_module,
                    "_run_probe",
                    _fake_probe(["x86_64", "arm64"], {"arm64"}),
                ),
                mock.patch.object(
                    macos_module, "run_command", _fake_run_command(calls)
                ),
            ):
                ok = sign_component(
                    component, "Cert", "com.amplifiedarchitect.tool", "runtime"
                )

            self.assertTrue(ok)
            codesign_calls = [c for c in calls if c[0] == "codesign"]
            self.assertEqual(len(codesign_calls), 2)
            for cmd in codesign_calls:
                self.assertNotEqual(cmd[-1], str(component))
                self.assertIn("--force", cmd)
                self.assertIn("--timestamp", cmd)
                self.assertIn("--identifier", cmd)
                self.assertIn("com.amplifiedarchitect.tool", cmd)
                self.assertIn("--options", cmd)
                self.assertIn("runtime", cmd)
            thin_calls = [c for c in calls if c[0] == "lipo" and "-thin" in c]
            self.assertEqual(
                {c[c.index("-thin") + 1] for c in thin_calls}, {"x86_64", "arm64"}
            )
            create_calls = [c for c in calls if c[0] == "lipo" and "-create" in c]
            self.assertEqual(len(create_calls), 1)
            self.assertEqual(component.read_bytes(), b"signed-fat")
            self.assertTrue(os.access(component, os.X_OK))
            self.assertEqual(
                sorted(p.name for p in Path(tmp).iterdir()), ["tool"]
            )

    def test_symmetric_fat_uses_single_codesign(self):
        for plist_archs in ({"x86_64", "arm64"}, set()):
            with self.subTest(plist_archs=plist_archs):
                with tempfile.TemporaryDirectory() as tmp:
                    component = self._make_component(tmp)
                    calls = []
                    with (
                        mock.patch.object(
                            macos_module,
                            "_run_probe",
                            _fake_probe(["x86_64", "arm64"], plist_archs),
                        ),
                        mock.patch.object(
                            macos_module, "run_command", _fake_run_command(calls)
                        ),
                    ):
                        ok = sign_component(component, "Cert")

                    self.assertTrue(ok)
                    self.assertEqual(len(calls), 1)
                    self.assertEqual(calls[0][0], "codesign")
                    self.assertEqual(calls[0][-1], str(component))
                    self.assertEqual(component.read_bytes(), b"original-fat")

    def test_non_macho_executable_uses_single_codesign(self):
        with tempfile.TemporaryDirectory() as tmp:
            component = self._make_component(tmp)
            calls = []
            with (
                mock.patch.object(
                    macos_module, "_run_probe", _fake_probe([], set(), macho=False)
                ),
                mock.patch.object(
                    macos_module, "run_command", _fake_run_command(calls)
                ),
            ):
                ok = sign_component(component, "Cert")

            self.assertTrue(ok)
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0][0], "codesign")
            self.assertEqual(calls[0][-1], str(component))

    def test_thin_single_arch_uses_single_codesign(self):
        with tempfile.TemporaryDirectory() as tmp:
            component = self._make_component(tmp)
            calls = []
            with (
                mock.patch.object(
                    macos_module, "_run_probe", _fake_probe(["arm64"], {"arm64"})
                ),
                mock.patch.object(
                    macos_module, "run_command", _fake_run_command(calls)
                ),
            ):
                ok = sign_component(component, "Cert")

            self.assertTrue(ok)
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0][0], "codesign")
            self.assertEqual(calls[0][-1], str(component))

    def test_failing_slice_codesign_keeps_original_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            component = self._make_component(tmp)
            calls = []
            with (
                mock.patch.object(
                    macos_module,
                    "_run_probe",
                    _fake_probe(["x86_64", "arm64"], {"arm64"}),
                ),
                mock.patch.object(
                    macos_module,
                    "run_command",
                    _fake_run_command(
                        calls, fail_predicate=lambda cmd: cmd[0] == "codesign"
                    ),
                ),
            ):
                ok = sign_component(component, "Cert")

            self.assertFalse(ok)
            self.assertEqual(component.read_bytes(), b"original-fat")
            self.assertTrue(os.access(component, os.X_OK))
            self.assertEqual(
                sorted(p.name for p in Path(tmp).iterdir()), ["tool"]
            )


class VerifySignatureComponentTest(unittest.TestCase):
    """The app-level --deep verify seals Resources executables as plain files
    without validating their own signatures; verify_signature must check each
    file-type component directly so a bad slice fails locally, not at Apple."""

    def _build_app(self, tmp):
        app_path = Path(tmp) / "Sumo.app"
        rg = (
            app_path
            / "Contents"
            / "Resources"
            / "SumoServer"
            / "default"
            / "resources"
            / "bin"
            / "sumo_server"
        )
        _write_exec(rg)
        return app_path, rg

    def test_fails_when_component_signature_invalid(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_path, rg = self._build_app(tmp)
            calls = []

            def run(cmd, cwd=None, check=True):
                calls.append(cmd)
                returncode = 1 if cmd[-1] == str(rg) else 0
                return _completed(cmd, returncode=returncode)

            with mock.patch.object(macos_module, "run_command", run):
                self.assertFalse(verify_signature(app_path))

            self.assertTrue(
                any(c[0] == "codesign" and c[-1] == str(rg) for c in calls)
            )

    def test_passes_and_verifies_each_component(self):
        with tempfile.TemporaryDirectory() as tmp:
            app_path, rg = self._build_app(tmp)
            calls = []

            with mock.patch.object(
                macos_module, "run_command", _fake_run_command(calls)
            ):
                self.assertTrue(verify_signature(app_path))

            self.assertTrue(
                any(
                    c[0] == "codesign" and "--verify" in c and c[-1] == str(rg)
                    for c in calls
                )
            )


class HelperEntitlementsSigningTest(unittest.TestCase):
    HELPER_ENTITLEMENTS = {
        "Sumo Dev Helper.app": "helper-entitlements.plist",
        "Sumo Dev Helper (Renderer).app": "helper-renderer-entitlements.plist",
        "Sumo Dev Helper (GPU).app": "helper-gpu-entitlements.plist",
        "Sumo Dev Helper (Plugin).app": "helper-plugin-entitlements.plist",
        "Sumo Dev Helper (Alerts).app": None,
    }

    def test_each_helper_is_signed_with_its_entitlements(self):
        with tempfile.TemporaryDirectory() as tmp:
            ctx = Context(
                chromium_src=Path(tmp) / "src",
                architecture="arm64",
                build_type="debug",
            )
            app_path = Path(tmp) / "out" / "Sumo Dev.app"
            helpers_dir = (
                app_path
                / "Contents"
                / "Frameworks"
                / ctx.product.mac_framework_name(ctx.build_type)
                / "Helpers"
            )
            for helper_name in self.HELPER_ENTITLEMENTS:
                (helpers_dir / helper_name).mkdir(parents=True)
            _write_exec(app_path / "Contents" / "MacOS" / "Sumo Dev")
            calls = []

            with mock.patch.object(
                macos_module, "run_command", _fake_run_command(calls)
            ):
                self.assertTrue(
                    macos_module.sign_all_components(
                        app_path, "Developer ID Application", ctx.root_dir, ctx
                    )
                )

            signed = {
                Path(cmd[-1]).name: cmd
                for cmd in calls
                if cmd[0] == "codesign" and "--sign" in cmd
            }
            for helper_name, entitlements_name in self.HELPER_ENTITLEMENTS.items():
                with self.subTest(helper=helper_name):
                    cmd = signed[helper_name]
                    if entitlements_name is None:
                        self.assertNotIn("--entitlements", cmd)
                    else:
                        entitlements = Path(cmd[cmd.index("--entitlements") + 1])
                        self.assertEqual(
                            entitlements,
                            ctx.get_entitlements_dir() / entitlements_name,
                        )

    def test_base_helper_entitlements_only_disable_library_validation(self):
        entitlements_path = (
            Path(__file__).resolve().parents[3]
            / "resources"
            / "entitlements"
            / "helper-entitlements.plist"
        )

        with entitlements_path.open("rb") as handle:
            entitlements = plistlib.load(handle)

        self.assertEqual(
            entitlements,
            {"com.apple.security.cs.disable-library-validation": True},
        )


if __name__ == "__main__":
    unittest.main()
