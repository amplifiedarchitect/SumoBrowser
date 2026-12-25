#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""make-msix.py — the Windows build as an MSIX package (research/release-plan.md section 9).

The package holds what mini_installer would install (Chromium's own list,
chrome/installer/mini_installer/chrome.release): sumo.exe at the top, the rest in the version
folder, the helpers (SumoTor, SumoLink, SumoServer) inside it. The manifest makes Sumo a full-trust
desktop app that can be the default browser (http/https, HTML and PDF files), with the
`sumo.exe` command alias. A Store app may start with the computer only through its startup task: the
package has one, off until Sumo's own setting turns it on (sumo_store.cc), into the system tray.

  python3 make-msix.py                      a test package, signed with this PC's test certificate
  python3 make-msix.py --sign none          unsigned (Windows installs no unsigned app package: this is
                                            only for the Store upload below)
  python3 make-msix.py --name N --publisher "CN=..." --publisher-display-name P --sign none
                                            the Store upload: the three identity values from
                                            Partner Center; Microsoft signs it after review
  python3 make-msix.py --sign-copy FILE     a copy of that upload, signed for a test on this PC with a
                                            certificate of the upload's own publisher name: only the
                                            signature differs from the file Microsoft gets

The test certificate (CN=Amplified Architect Sumo Test) lives in the current user's certificate
store, its private key not exportable; its public half goes to $SUMO/sigs/ (gitignored). Installing
a package signed with it needs the certificate trusted on this PC (verify-msix.py).

Prints each package's path. Exits 1 on any failure.
"""
import argparse
import configparser
import glob
import os
import re
import shutil
import subprocess
import sys
import zipfile
from xml.etree import ElementTree
from xml.sax.saxutils import escape, quoteattr

HERE = os.path.dirname(os.path.abspath(__file__))


def _layout():
    """The build layout from sumo-paths.sh (read as the test scripts read it, without their CDP modules)."""
    if "SUMO_RUN_DIR_WIN" in os.environ:
        return dict(os.environ)
    out = subprocess.run(["bash", "-c", 'source "$0" && env -0', HERE + "/sumo-paths.sh"],
                         capture_output=True, check=True).stdout.decode()
    return dict(kv.split("=", 1) for kv in out.split("\0") if "=" in kv)


LAYOUT = _layout()
SUMO = LAYOUT["SUMO"]
PS = LAYOUT["SUMO_POWERSHELL"]


def win_path(p):
    return subprocess.run(["wslpath", "-w", p], capture_output=True, text=True, check=True).stdout.strip()


BROWSER = os.path.normpath(os.path.join(HERE, "../.."))
LOGO = os.path.join(BROWSER, "resources/sumo/icons/product_logo_1024.png")
CERT_PS1 = os.path.join(HERE, "windows/msix-test-cert.ps1")
SDK_BINS = ["/mnt/c/Program Files (x86)/Windows Kits/10/bin/10.0.28000.0/x64"]
TEST_PUBLISHER = "CN=Amplified Architect Sumo Test"

# chrome.release sections a Windows release build uses: [GENERAL] always, the rest when the build
# made their files (Chromium's create_installer_archive.py decides the same from gn args).
SECTIONS = ["GENERAL", "HIDPI", "SNAPSHOTBLOB", "DXC", "FFMPEG"]
REQUIRED = ["sumo.exe", "chrome.dll", "chrome_elf.dll", "resources.pak", "icudtl.dat",
            "SumoLink/sumo-link.exe", "SumoTor/tor.exe", "SumoTor/lyrebird.exe", "SumoTor/pt_config.json"]

HTML_TYPES = [".htm", ".html", ".shtml", ".xht", ".xhtml"]
# The manifest names each logo plainly (Assets\\StoreLogo.png); the files carry resource qualifiers and
# resources.pri maps the plain name to the sharpest file for the display (make_pri).
ICONS = {"StoreLogo": (50, 50), "Square44x44Logo": (44, 44),
         "Square150x150Logo": (150, 150), "Wide310x150Logo": (310, 150)}
SCALES = (100, 125, 150, 200, 400)      # display scales
TARGET_SIZES = (16, 24, 32, 48, 256)    # the app icon at exact pixels: taskbar, Start, Explorer


def die(msg):
    print(f"make-msix: {msg}", file=sys.stderr)
    sys.exit(1)


def chromium_version(build):
    found = [m for m in glob.glob(os.path.join(build, "*.*.*.*.manifest"))
             if re.fullmatch(r"\d+\.\d+\.\d+\.\d+\.manifest", os.path.basename(m))]
    if len(found) != 1:
        die(f"want one <version>.manifest in {build}, found {len(found)}")
    return os.path.basename(found[0])[:-len(".manifest")]


def msix_version(chromium, release):
    """Chromium a.b.c.d with Sumo release r -> a.c.(d*100+r).0: rises with every Chromium and
    Sumo release, each part under 65536, and the fourth part 0 (the Store keeps it). An official
    build of release r carries r as b (chrome/VERSION's MINOR), so b is the release when
    none is given; b is 0 in every other build."""
    a, b, c, d = (int(x) for x in chromium.split("."))
    if b and not release:
        release = b
    if b not in (0, release) or not 0 <= release < 100 or d * 100 + release > 65535 or c > 65535:
        die(f"no MSIX version for Chromium {chromium} release {release}")
    return f"{a}.{c}.{d * 100 + release}.0"


def stage(build, layout, version):
    """Copy chrome.release's files from the build into the layout, as mini_installer would."""
    release = os.path.join(LAYOUT["CHROMIUM_SRC"],
                           "chrome/installer/mini_installer/chrome.release")
    config = configparser.ConfigParser()
    config.optionxform = str  # file names keep their case
    config.read_dict({"DEFAULT": {"ChromeDir": "@", "VersionDir": "@\\" + version}})
    if not config.read(release):
        die(f"cannot read {release}")
    count = 0
    for section in SECTIONS:
        if not config.has_section(section):
            continue
        for option in config.options(section):
            if option in ("ChromeDir", "VersionDir"):
                continue
            dest = config.get(section, option).replace("\\", "/").rstrip("/")
            dest = os.path.join(layout, dest.replace("@", "", 1).lstrip("/"))
            for src in glob.glob(os.path.join(build, option.replace("\\", "/"))):
                # A helper the build moved aside while it ran (sumo-paths.sh) is no part of Sumo.
                if os.path.isdir(src) or src.endswith(".sumo-old"):
                    continue
                os.makedirs(dest, exist_ok=True)
                shutil.copy(src, os.path.join(dest, os.path.basename(src)))
                count += 1
    for rel in REQUIRED:
        top = os.path.join(layout, rel)
        inner = os.path.join(layout, version, rel)
        if not (os.path.exists(top) or os.path.exists(inner)):
            die(f"{rel} is missing from the build ({build})")
    return count


def write_icons(root):
    """Each logo at every display scale, and the app icon at every target size (plated, and unplated
    for the taskbar), into root/Assets. Returns the number of files."""
    from PIL import Image
    assets = os.path.join(root, "Assets")
    os.makedirs(assets, exist_ok=True)
    logo = Image.open(LOGO).convert("RGBA")

    def draw(w, h):
        side = min(w, h)
        icon = logo.resize((side, side), Image.LANCZOS)
        canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        canvas.paste(icon, ((w - side) // 2, (h - side) // 2), icon)
        return canvas

    files = []
    for name, (w, h) in ICONS.items():
        for scale in SCALES:
            files.append((f"{name}.scale-{scale}.png", draw(round(w * scale / 100), round(h * scale / 100))))
    for size in TARGET_SIZES:
        icon = draw(size, size)
        files += [(f"Square44x44Logo.targetsize-{size}.png", icon),
                  (f"Square44x44Logo.targetsize-{size}_altform-unplated.png", icon)]
    for name, image in files:
        image.save(os.path.join(assets, name))
    return len(files)


def make_pri(pri_root, layout):
    """resources.pri for the layout, indexed from pri_root (Assets + the manifest only, so the
    browser's files stay out of the index): the plain logo names -> the qualified files."""
    shutil.copy(os.path.join(layout, "AppxManifest.xml"), pri_root)
    config = pri_root.rstrip("/") + "-priconfig.xml"     # outside the indexed folder
    pri = os.path.join(layout, "resources.pri")
    makepri = sdk_tool("makepri.exe")
    run([makepri, "createconfig", "/cf", win_path(config), "/dq", "en-US", "/pv", "10.0.0", "/o"],
        "makepri createconfig")
    # One package, so one index: drop the default split into per-scale resource packs.
    with open(config, encoding="utf-8") as f:
        text = f.read()
    text, n = re.subn(r"\s*<packaging>.*?</packaging>", "", text, flags=re.S)
    if n != 1:
        die(f"makepri's default config changed (no <packaging> element): {config}")
    with open(config, "w", encoding="utf-8") as f:
        f.write(text)
    run([makepri, "new", "/pr", win_path(pri_root), "/cf", win_path(config),
         "/mn", win_path(os.path.join(pri_root, "AppxManifest.xml")), "/of", win_path(pri), "/o"],
        "makepri new")
    os.remove(config)
    extra = [f for f in os.listdir(layout) if f.endswith(".pri") and f != "resources.pri"]
    if extra:
        die(f"makepri wrote resource packs: {extra}")
    shutil.rmtree(os.path.join(layout, "Assets"), ignore_errors=True)
    shutil.copytree(os.path.join(pri_root, "Assets"), os.path.join(layout, "Assets"))


def manifest(name, publisher, publisher_display, version, chromium):
    # Chrome's own registration passes a link as one argument after --single-argument
    # (uap3 elements carry Parameters).
    params = 'Parameters="--single-argument %1"'
    # The startup task starts Sumo as the Run entry of another install does (sumo_link_manager.cc,
    # LoginCommand): no window, in the tray.
    start = "--no-startup-window --sumo-start-in-tray"
    html = "".join(f"<uap:FileType>{t}</uap:FileType>" for t in HTML_TYPES)
    return f"""<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
         xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
         xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
         xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
         xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
         xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
         IgnorableNamespaces="uap uap3 uap10 desktop rescap">
  <Identity Name={quoteattr(name)} Publisher={quoteattr(publisher)} Version="{version}"
            ProcessorArchitecture="x64"/>
  <Properties>
    <DisplayName>Sumo</DisplayName>
    <PublisherDisplayName>{escape(publisher_display)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0"/>
  </Dependencies>
  <Resources>
    <Resource Language="en-us"/>
  </Resources>
  <Applications>
    <Application Id="Sumo" Executable="sumo.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="Sumo" Description="Sumo, the private browser by Amplified Architect"
                          BackgroundColor="transparent"
                          Square150x150Logo="Assets\\Square150x150Logo.png"
                          Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png"/>
      </uap:VisualElements>
      <Extensions>
        <uap3:Extension Category="windows.appExecutionAlias" Executable="sumo.exe"
                        EntryPoint="Windows.FullTrustApplication">
          <uap3:AppExecutionAlias>
            <desktop:ExecutionAlias Alias="sumo.exe"/>
          </uap3:AppExecutionAlias>
        </uap3:Extension>
        <desktop:Extension Category="windows.startupTask" Executable="sumo.exe"
                           EntryPoint="Windows.FullTrustApplication" uap10:Parameters="{start}">
          <desktop:StartupTask TaskId="Sumo" Enabled="false" DisplayName="Sumo"/>
        </desktop:Extension>
        <uap3:Extension Category="windows.protocol">
          <uap3:Protocol Name="http" {params}><uap:DisplayName>Sumo HTML Document</uap:DisplayName></uap3:Protocol>
        </uap3:Extension>
        <uap3:Extension Category="windows.protocol">
          <uap3:Protocol Name="https" {params}><uap:DisplayName>Sumo HTML Document</uap:DisplayName></uap3:Protocol>
        </uap3:Extension>
        <uap3:Extension Category="windows.fileTypeAssociation">
          <uap3:FileTypeAssociation Name="html" {params}>
            <uap:DisplayName>Sumo HTML Document</uap:DisplayName>
            <uap:SupportedFileTypes>{html}</uap:SupportedFileTypes>
          </uap3:FileTypeAssociation>
        </uap3:Extension>
        <uap3:Extension Category="windows.fileTypeAssociation">
          <uap3:FileTypeAssociation Name="pdf" {params}>
            <uap:DisplayName>Sumo PDF Document</uap:DisplayName>
            <uap:SupportedFileTypes><uap:FileType>.pdf</uap:FileType></uap:SupportedFileTypes>
          </uap3:FileTypeAssociation>
        </uap3:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities>
    <Capability Name="internetClient"/>
    <rescap:Capability Name="runFullTrust"/>
  </Capabilities>
</Package>
"""


def sdk_tool(name):
    for d in SDK_BINS + [os.path.join(
            LAYOUT["CHROMIUM_SRC"],
            "third_party/depot_tools/win_toolchain/vs_files/9d272ba88d/Windows Kits/10/bin/10.0.28000.0/x64")]:
        if os.path.exists(os.path.join(d, name)):
            return os.path.join(d, name)
    die(f"{name} not found (Windows SDK)")


def run(cmd, what):
    r = subprocess.run(cmd, capture_output=True, text=True, errors="replace", stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        die(f"{what} failed ({r.returncode}):\n{r.stdout[-3000:]}\n{r.stderr[-2000:]}")
    return r.stdout


def test_certificate(cer, subject=TEST_PUBLISHER):
    """This PC's test certificate (made once): its thumbprint; the public half written to cer."""
    out = run([PS, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
               "-File", win_path(CERT_PS1), "-Subject", subject,
               "-CerPath", win_path(cer)], "test certificate")
    thumb = out.strip().splitlines()[-1].strip() if out.strip() else ""
    if not re.fullmatch(r"[0-9A-F]{40}", thumb):
        die(f"no certificate thumbprint from {CERT_PS1}: {out[-500:]}")
    return thumb


def sign(package, cer, subject=TEST_PUBLISHER):
    os.makedirs(os.path.dirname(cer), exist_ok=True)
    thumb = test_certificate(cer, subject)
    run([sdk_tool("signtool.exe"), "sign", "/fd", "SHA256", "/s", "My", "/sha1", thumb, "/q",
         win_path(package)], "signtool sign")
    print(f"signed with the test certificate {thumb} ({cer})")


def sign_copy(upload):
    """The unsigned Store upload, copied and signed under its own publisher name."""
    with zipfile.ZipFile(upload) as z:
        if "AppxSignature.p7x" in z.namelist():
            die(f"{upload} is signed already")
        xml = z.read("AppxManifest.xml")
    publisher = ElementTree.fromstring(xml).find("{*}Identity").get("Publisher")
    package = re.sub(r"(-unsigned)?\.msix$", "-store-test.msix", upload)
    shutil.copyfile(upload, package)
    sign(package, os.path.join(SUMO, "sigs/sumo-msix-store-test.cer"), publisher)
    print(f"package ({os.path.getsize(package) / 2**20:.0f} MB): {package}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--build", help="the build folder (default: the run copy of SUMO_OUT_NAME)")
    ap.add_argument("--out", default=os.path.join(SUMO, "build/msix"))
    ap.add_argument("--release", type=int, default=0, help="Sumo's release number (sumo_release_number)")
    ap.add_argument("--name", default="AmplifiedArchitect.Sumo")
    ap.add_argument("--publisher", default=TEST_PUBLISHER)
    ap.add_argument("--publisher-display-name", default="Amplified Architect")
    ap.add_argument("--sign", choices=["test", "none"], default="test")
    ap.add_argument("--sign-copy", metavar="FILE", help="sign a test copy of this unsigned Store upload")
    args = ap.parse_args()
    if args.sign_copy:
        return sign_copy(args.sign_copy)
    if args.sign != "none" and args.publisher != TEST_PUBLISHER:
        die("--sign test signs as the test certificate: keep the test publisher, or --sign none")

    out_name = LAYOUT.get("SUMO_OUT_NAME")
    if not args.build and not out_name:
        die("--build, or SUMO_OUT_NAME (no Chromium tree to name the out dir from)")
    build = args.build or f"{LAYOUT['SUMO_RUN_DIR']}/{out_name}"
    chromium = chromium_version(build)
    version = msix_version(chromium, args.release)
    os.makedirs(args.out, exist_ok=True)
    layout = os.path.join(args.out, f"layout-{version}")
    shutil.rmtree(layout, ignore_errors=True)
    files = stage(build, layout, chromium)
    pri_root = os.path.join(args.out, f"pri-{version}")
    shutil.rmtree(pri_root, ignore_errors=True)
    icons = write_icons(pri_root)
    print(f"layout: {files} files from {build} (Chromium {chromium}) + {icons} icons, package version {version}")

    variants = [("", args.publisher, True) if args.sign == "test" else ("-unsigned", args.publisher, False)]
    for suffix, publisher, signed in variants:
        package = os.path.join(args.out, f"Sumo-{version}-x64{suffix}.msix")
        if os.path.exists(package):
            os.remove(package)
        with open(os.path.join(layout, "AppxManifest.xml"), "w", encoding="utf-8") as f:
            f.write(manifest(args.name, publisher, args.publisher_display_name, version, chromium))
        make_pri(pri_root, layout)
        run([sdk_tool("makeappx.exe"), "pack", "/o", "/h", "SHA256", "/d", win_path(layout),
             "/p", win_path(package)], "makeappx pack")
        if signed:
            sign(package, os.path.join(SUMO, "sigs/sumo-msix-test.cer"))
        print(f"package ({os.path.getsize(package) / 2**20:.0f} MB): {package}")
    shutil.rmtree(layout, ignore_errors=True)
    shutil.rmtree(pri_root, ignore_errors=True)


if __name__ == "__main__":
    main()
