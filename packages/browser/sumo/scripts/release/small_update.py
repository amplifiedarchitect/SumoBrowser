#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""small_update.py: a release's small update, the program the browser's updater downloads.

It is sumo_updater.exe (chrome/installer/sumo_updater, built beside every installer) with the
changes from the last releases packed behind it. On the user's PC it rebuilds this release's
setup.exe and chrome.7z from the Sumo that is installed, checks them, and runs setup. From any
other version, or when a file isn't as expected, it downloads the full installer instead.

  small_update.py --stub sumo_updater.exe --zucchini zucchini.exe --new NEW --old OLD [--old OLD ...]
                  --full-url URL --work DIR --out FILE

  --new, --old   mini_installer.exe of this release, and of each release it can update from
  --full-url     where this release's full installer (--new, byte for byte) is downloaded
  --work         kept between runs: patches are stored there by the files' hashes, because the
                 one of chrome.dll takes about 8 minutes

The package is a 7z archive after the program's last section: 8 bytes SUMOUPD1, its length (8 bytes,
little endian), the archive. update.json in it says how each file is made (update_package.cc reads it).
"""
import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

MAGIC = b"SUMOUPD1"
SMALL = 1024            # a changed or tiny file under this goes in as it is
SETUP = "Installer/setup.exe"  # where an install keeps its setup.exe, inside the version folder


def die(msg):
    sys.exit(f"[small-update] {msg}")


def sha256(path: Path) -> str:
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def seven_zip(*args, **kw):
    r = subprocess.run(["7z", *map(str, args)], capture_output=True, text=True, **kw)
    if r.returncode:
        die(f"7z {args[0]} failed: {(r.stdout + r.stderr).strip()[-300:]}")
    return r.stdout


def windows_path(path: Path) -> str:
    r = subprocess.run(["wslpath", "-w", str(path)], capture_output=True, text=True, check=True)
    return r.stdout.strip()


class Release:
    """The files of one mini_installer.exe: setup.exe, chrome.7z and what is inside it."""

    def __init__(self, installer: Path, work: Path):
        self.installer = installer
        self.sha256 = sha256(installer)
        self.dir = work / "releases" / self.sha256[:16]
        if not (self.dir / "done").exists():
            shutil.rmtree(self.dir, ignore_errors=True)
            raw = self.dir / "raw"
            raw.mkdir(parents=True)
            seven_zip("x", "-tpe", "-y", f"-o{raw}", installer, ".rsrc/B7/CHROME.PACKED.7Z", ".rsrc/BL/SETUP.EX_")
            seven_zip("x", "-y", f"-o{self.dir}", raw / ".rsrc/B7/CHROME.PACKED.7Z")
            seven_zip("x", "-y", f"-o{self.dir}", raw / ".rsrc/BL/SETUP.EX_")
            seven_zip("x", "-y", f"-o{self.dir}/files", self.archive)
            shutil.rmtree(raw)
            (self.dir / "done").touch()
        for f in (self.archive, self.setup):
            if not f.is_file():
                die(f"{installer}: no {f.name} inside")
        self.root = self.dir / "files/Chrome-bin"
        versions = [d.name for d in self.root.iterdir() if d.is_dir()]
        if len(versions) != 1:
            die(f"{installer}: expected one version folder, found {versions}")
        self.version = versions[0]
        self.hashes = {}

    @property
    def archive(self):
        return self.dir / "chrome.7z"

    @property
    def setup(self):
        return self.dir / "setup.exe"

    def installed(self) -> dict:
        """Installed name (as under Application) -> the file, for every file an install has."""
        names = {str(f.relative_to(self.root)): f for f in self.root.rglob("*") if f.is_file()}
        names[f"{self.version}/{SETUP}"] = self.setup
        return names

    def hash(self, path: Path) -> str:
        if path not in self.hashes:
            self.hashes[path] = sha256(path)
        return self.hashes[path]

    def layout(self):
        """(offset, size, file) of every file in chrome.7z, which stores them unpacked one after another."""
        entries, entry = [], {}
        for line in seven_zip("l", "-slt", self.archive).split("----------\n", 1)[1].splitlines() + [""]:
            if " = " in line:
                key, value = line.split(" = ", 1)
                entry[key] = value
            elif not line and entry:
                entries.append(entry)
                entry = {}
        offset, out = 32, []
        with open(self.archive, "rb") as archive:
            for e in entries:
                size = int(e.get("Size") or 0)
                if e.get("Attributes", "").startswith("D") or not size:
                    continue
                path = self.dir / "files" / e["Path"].replace("\\", "/")
                archive.seek(offset)
                digest, left = hashlib.sha256(), size
                while left:
                    chunk = archive.read(min(left, 1 << 22))
                    if not chunk:
                        break
                    digest.update(chunk)
                    left -= len(chunk)
                if digest.hexdigest() != self.hash(path):
                    die(f"{self.archive}: {e['Path']} is not stored at {offset}; is the archive compressed?")
                out.append((offset, size, path))
                offset += size
        return out


class Package:
    """The parts that go into the archive, each stored once."""

    def __init__(self, folder: Path, work: Path, zucchini: Path):
        self.folder, self.patches, self.zucchini = folder, work / "patches", zucchini
        self.patches.mkdir(parents=True, exist_ok=True)
        self.names = {}
        self.pool = ThreadPoolExecutor(max_workers=4)

    def add(self, data: bytes) -> str:
        key = hashlib.sha256(data).hexdigest()
        if key not in self.names:
            self.names[key] = f"p{len(self.names)}"
            (self.folder / self.names[key]).write_bytes(data)
        return self.names[key]

    def patch(self, old: Path, old_sha: str, new: Path, new_sha: str) -> bytes:
        kept = self.patches / f"{old_sha[:32]}-{new_sha[:32]}"
        if not kept.exists():
            part = kept.with_suffix(".part")
            part.unlink(missing_ok=True)
            r = subprocess.run([str(self.zucchini), "-gen", *(windows_path(p) for p in (old, new)),
                                windows_path(part.parent) + "\\" + part.name], capture_output=True, text=True)
            if r.returncode or not part.exists():
                die(f"no patch for {new.name}: {(r.stdout + r.stderr).strip()[-300:]}")
            part.rename(kept)
        return kept.read_bytes()


def changes(old: Release, new: Release, pack: Package) -> dict:
    """update.json's entry for one old version: how setup.exe and chrome.7z are made from it."""
    have = old.installed()
    by_hash = {}
    for name, f in have.items():
        by_hash.setdefault(old.hash(f), name)

    def part(f: Path, name: str, size: int):
        digest = new.hash(f)
        if size >= SMALL and digest in by_hash:
            return {"size": size, "old": by_hash[digest], "old_sha256": digest}
        before = have.get(name.replace(new.version, old.version))
        if size < SMALL or before is None or before.stat().st_size < SMALL:
            return f.read_bytes()
        patch = pack.patch(before, old.hash(before), f, digest)
        if len(patch) >= size:
            return f.read_bytes()
        return {"size": size, "old": name.replace(new.version, old.version), "old_sha256": old.hash(before),
                "patch": pack.add(patch)}

    def output(path: Path, parts):
        joined, plain = [], b""
        for p in [*parts, None]:
            if isinstance(p, bytes):
                plain += p
                continue
            if plain:
                joined.append({"size": len(plain), "data": pack.add(plain)})
                plain = b""
            if p:
                joined.append(p)
        if sum(p["size"] for p in joined) != path.stat().st_size:
            die(f"{path.name}: the parts don't add up")
        return {"size": path.stat().st_size, "sha256": new.hash(path), "parts": joined}

    files = new.layout()
    made = list(pack.pool.map(lambda e: part(e[2], str(e[2].relative_to(new.root)), e[1]), files))
    with open(new.archive, "rb") as archive:
        head = archive.read(32)
        end = files[-1][0] + files[-1][1]
        archive.seek(end)
        tail = archive.read()
    return {"setup": output(new.setup, [part(new.setup, f"{new.version}/{SETUP}", new.setup.stat().st_size)]),
            "archive": output(new.archive, [head, *made, tail])}


def end_of_sections(image: bytes) -> int:
    nt = struct.unpack_from("<I", image, 0x3C)[0]
    if image[:2] != b"MZ" or image[nt:nt + 4] != b"PE\0\0":
        die("the stub is not a Windows program")
    count, optional = struct.unpack_from("<H", image, nt + 6)[0], struct.unpack_from("<H", image, nt + 20)[0]
    table = nt + 24 + optional
    return max(sum(struct.unpack_from("<II", image, table + 40 * i + 16)) for i in range(count))


def attach(stub: Path, payload: Path, out: Path):
    """The program with the package behind it."""
    image = stub.read_bytes()
    if end_of_sections(image) != len(image):
        die(f"{stub}: something is already behind the program")
    data = payload.read_bytes()
    out.write_bytes(image + MAGIC + struct.pack("<Q", len(data)) + data)


def read_package(update: Path) -> bytes:
    """The package behind a small update (a 7z archive)."""
    image = update.read_bytes()
    at = end_of_sections(image)
    if image[at:at + len(MAGIC)] != MAGIC:
        die(f"{update}: no package inside")
    return image[at + 16:at + 16 + struct.unpack_from("<Q", image, at + 8)[0]]


def read_update(update: Path) -> dict:
    """The update.json of a small update."""
    with tempfile.TemporaryDirectory() as tmp:
        package = Path(tmp) / "package.7z"
        package.write_bytes(read_package(update))
        seven_zip("x", "-y", f"-o{tmp}", package, "update.json")
        return json.loads((Path(tmp) / "update.json").read_text())


def build(stub: Path, zucchini: Path, new: Path, old: list, full_url: str, work: Path, out: Path) -> dict:
    release = Release(new, work)
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        folder = Path(tmp) / "package"
        folder.mkdir()
        pack = Package(folder, work, zucchini)
        update = {"version": release.version,
                  "full": {"url": full_url, "size": new.stat().st_size, "sha256": release.sha256},
                  "from": {}}
        for installer in old:
            before = Release(installer, work)
            if before.version == release.version or before.version in update["from"]:
                die(f"{installer}: version {before.version} again")
            update["from"][before.version] = changes(before, release, pack)
        write(update, folder, stub, out)
    print(f"[small-update] {out.name}: {release.version} from {', '.join(update['from'])}; "
          f"{out.stat().st_size / 1e6:.1f} MB instead of {new.stat().st_size / 1e6:.0f}")
    return update


def write(update: dict, folder: Path, stub: Path, out: Path):
    (folder / "update.json").write_text(json.dumps(update, separators=(",", ":")))
    payload = folder.parent / "package.7z"
    payload.unlink(missing_ok=True)
    seven_zip("a", "-t7z", "-m0=lzma:d=64m:fb=273", "-mx=9", "-ms=on", "-mhc=on", "-mtm=off", "-mta=off", payload,
              *sorted(os.listdir(folder)), cwd=folder)
    attach(stub, payload, out)


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--stub", type=Path, required=True)
    p.add_argument("--zucchini", type=Path, required=True)
    p.add_argument("--new", type=Path, required=True)
    p.add_argument("--old", type=Path, action="append", required=True)
    p.add_argument("--full-url", required=True)
    p.add_argument("--work", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    a = p.parse_args()
    if not a.full_url.startswith("https://"):
        die(f"--full-url {a.full_url!r}: the release's https download address")
    a.work.mkdir(parents=True, exist_ok=True)
    build(a.stub, a.zucchini, a.new, a.old, a.full_url, a.work, a.out)


if __name__ == "__main__":
    main()
