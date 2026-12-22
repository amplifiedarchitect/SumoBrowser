# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""ui_strings.py — Sumo's name in Chromium's own strings, and their translations.

prep's product strings (bos_build string_replaces: chromium_strings.grd and its part) cover the strings that name
the product on purpose. Chromium names "Chrome" or "Chromium" as plain text in many more ("Set Chrome as default
browser", "restore your Chrome settings"): those files get a second, narrower pattern set (UI_PATTERNS), with a
keep list for what really is Google's (Chrome Web Store, Chrome Enterprise, the Chromium credit on About, the
"Google Chrome" import source).

Translations: grit keys each translation (.xtb) by a fingerprint of the English text, so a changed English text
matches no translation and shows in English. For every message whose fingerprint changes, the matching .xtb entry
takes the new id, and every translation of these files gets the same patterns ("Chrome-Browser" -> "Sumo-Browser").

Used by prep.py (product group before the patches, the UI group after them: Sumo's patches add strings to
generated_resources.grd and settings_strings.grdp, and their context lines still say Chrome) and by smoke-test.sh
(`python3 ui_strings.py --count DIR...`: strings that still name Chrome/Chromium outside the keep list).
"""
import contextlib
import io
import re
import sys
from collections import namedtuple
from pathlib import Path

# The parent .grd of every desktop strings file that names Chrome/Chromium as plain text (every such .grd/.grdp
# file is part of one of these). The *_google_chrome_* twins are not built (branding chromium).
UI_GRDS = (
    "chrome/app/generated_resources.grd",
    "components/components_strings.grd",
    "components/components_chromium_strings.grd",
    "components/privacy_sandbox_strings.grd",
    "extensions/strings/extensions_strings.grd",
)
# The product group: bos_build/steps/resources/string_replaces.py target_files, under this parent.
PRODUCT_GRD = "chrome/app/chromium_strings.grd"

UI_PATTERNS = (
    (r"\bGoogle Chrome\b", "Sumo"),
    (r"\bChromium\b", "Sumo"),
    (r"\bChrome\b", "Sumo"),
)

# Text that stays as it is: Google's own products and programs, and the About credit. Lowercase chrome:// and
# names inside words (ChromeOS, Chromebook) never match the patterns' \b...\b anyway.
KEEP = (
    r"Chrome Web Store",
    r"Chrome Root (?:Store|Program)",
    r"Chrome Enterprise",
    r"Chrome Remote Desktop",
    r"Chrome for Testing",
    r"Chrome OS\b",
    r"Chromium OS\b",
    r"Chrome Extensions and Chrome Web Store skill",
    r"Chromium open source project",
    # About: "Sumo is made possible by the <link>Chromium</link> open source project" (.grd and .xtb forms).
    r"Chromium(?=<ph name=\"END_LINK_CHROMIUM\")",
)
# Whole messages that stay: Sumo's importer lists the real Google Chrome as a source.
KEEP_MESSAGES = ("IDS_IMPORT_FROM_CHROME",)

# In built strings (count_names) the placeholders are resolved: the About credit's link and the import source.
COUNT_KEEP = (r">Chromium</a>", r"^\s*Google Chrome\s*$")

_KEEP_RE = re.compile("|".join(f"(?:{k})" for k in KEEP))
_COUNT_KEEP_RE = re.compile("|".join(f"(?:{k})" for k in KEEP + COUNT_KEEP))
_KEEP_MSG_RE = re.compile(
    r"<message\s+name=\"(?:%s)\"[\s\S]*?</message>" % "|".join(map(re.escape, KEEP_MESSAGES)))
# A keep list: text left as it is (re), whole messages left as they are (msg_re over the .grd text, and their names
# for the translations). The desktop's is DESKTOP_KEEP; Android on Brave has its own (the Android repo's
# android/brave_strings.py).
Keep = namedtuple("Keep", "re msg_re messages")
DESKTOP_KEEP = Keep(_KEEP_RE, _KEEP_MSG_RE, KEEP_MESSAGES)
_NAME_RE = re.compile(r"\b(?:Chrome|Chromium)\b")
_PART_RE = re.compile(r"<part\s+file=\"([^\"]+)\"")
_XTB_RE = re.compile(r"<file\s+[^>]*?\bpath=\"([^\"]+\.xtb)\"")     # Brave writes lang= first
_TRANSLATION_RE = re.compile(r"(<translation\s+id=\")(\d+)(\"[^>]*>)([\s\S]*?)(</translation>)")


def replace(text, patterns, keep=True):
    """`patterns` applied to `text`, the keep list (and kept messages) left as they are. `keep`: True (the
    desktop's), False (none) or a Keep."""
    if keep is True:
        keep = DESKTOP_KEEP
    saved = []

    def stash(m):
        saved.append(m.group(0))
        return f"\x00{len(saved) - 1}\x00"

    if keep:
        if keep.msg_re is not None:
            text = keep.msg_re.sub(stash, text)
        text = keep.re.sub(stash, text)
    for pattern, repl in patterns:
        text = re.sub(pattern, repl, text)
    return re.sub(r"\x00(\d+)\x00", lambda m: saved[int(m.group(1))], text)


def grd_files(src, grd):
    """(the .grd and every .grdp under it, its .xtb files), relative to src, from a plain scan."""
    src = Path(src)
    files, todo = [], [grd]
    while todo:
        rel = todo.pop()
        files.append(rel)
        text = (src / rel).read_text(encoding="utf-8")
        base = Path(rel).parent
        todo += [str(base / p) for p in _PART_RE.findall(text)]
    text = (src / grd).read_text(encoding="utf-8")
    xtbs = [str(Path(grd).parent / p) for p in _XTB_RE.findall(text)]
    return files, xtbs


def owned_files(src):
    """Every file the rename reads or writes (prep stages and owns them)."""
    out = set()
    for grd in UI_GRDS + (PRODUCT_GRD,):
        files, xtbs = grd_files(src, grd)
        out.update(files)
        out.update(xtbs)
    return out


def _grit():
    """grit from the tree itself (tools/grit), imported once."""
    from grit import grd_reader  # noqa: E402 (path set by message_ids)
    from grit.node import message as message_node
    return grd_reader, message_node


_DEFINES = {}   # per .grd: the <if> variables grit asked for (the second parse needs no retries)


def message_ids(src, grd, grit_dir, platform="win32"):
    """{message name: [translation ids]} for every message of the .grd (all <if> branches)."""
    if str(grit_dir) not in sys.path:
        sys.path.insert(0, str(grit_dir))
    grd_reader, message_node = _grit()
    defines = _DEFINES.setdefault(grd, {})
    for _ in range(200):          # grit checks unique ids over the active <if> branches: any value will do
        try:
            with contextlib.redirect_stdout(io.StringIO()):     # grit prints each failed try
                res = grd_reader.Parse(str(Path(src) / grd), debug=False, defines=defines,
                                       target_platform=platform)
            break
        except AssertionError as e:
            m = re.search(r"undefined Grit variable found: (\w+)", str(e))
            if not m:
                raise
            defines[m.group(1)] = False
    else:
        raise RuntimeError(f"{grd}: too many undefined grit variables")
    ids = {}
    for node in res.Preorder():
        if isinstance(node, message_node.MessageNode):
            ids.setdefault(node.attrs["name"], []).append(node.GetCliques()[0].GetMessage().GetId())
    return ids


def rename(src, grd, patterns, grit_dir, files=None, keep=True, platform="win32", xtb_patterns=None):
    """Apply `patterns` to the .grd's files (default: the .grd and all its parts) and carry its translations.
    `xtb_patterns`: the translations' own (default `patterns`). Returns (files changed, translations re-keyed,
    translations changed)."""
    src = Path(src)
    kept_names = (DESKTOP_KEEP if keep is True else keep).messages if keep else ()
    xtb_patterns = patterns if xtb_patterns is None else xtb_patterns
    all_files, xtbs = grd_files(src, grd)
    before = message_ids(src, grd, grit_dir, platform)
    count = 0
    for rel in files or all_files:
        p = src / rel
        text = p.read_text(encoding="utf-8")
        new = replace(text, patterns, keep)
        if new != text:
            count += 1
            p.write_text(new, encoding="utf-8")
    after = message_ids(src, grd, grit_dir, platform)
    remap, kept = {}, set()
    for name, old_ids in before.items():
        new_ids = after.get(name, [])
        if name in kept_names:
            kept.update(old_ids)
        for old, new in zip(old_ids, new_ids):
            if old != new:
                remap[old] = new
    rekeyed = changed = 0
    for rel in xtbs:
        p = src / rel
        if not p.exists():
            continue
        text = p.read_text(encoding="utf-8")
        # Two English texts can become one ("Chrome X", "Chromium X" -> "Sumo X"): an id is taken once, the
        # other entry keeps its old id (unused, harmless); grit refuses two translations of one message.
        taken = set(m.group(2) for m in _TRANSLATION_RE.finditer(text))

        def fix(m):
            nonlocal rekeyed, changed
            tid, body = m.group(2), m.group(4)
            if tid in kept:
                return m.group(0)
            new_body = replace(body, xtb_patterns, keep)
            if tid in remap and remap[tid] not in taken:
                tid = remap[tid]
                taken.add(tid)
                rekeyed += 1
            if new_body != body:
                changed += 1
            return m.group(1) + tid + m.group(3) + new_body + m.group(5)

        new = _TRANSLATION_RE.sub(fix, text)
        if new != text:
            p.write_text(new, encoding="utf-8")
    return count, rekeyed, changed


def count_names(dirs):
    """Resources (extracted .pak files) whose text still names Chrome/Chromium outside the keep list."""
    n = 0
    for d in dirs:
        for f in Path(d).iterdir():
            try:
                text = f.read_bytes().decode("utf-8")
            except (UnicodeDecodeError, IsADirectoryError):
                continue
            if _NAME_RE.search(_COUNT_KEEP_RE.sub("", text)):
                n += 1
    return n


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "--count":
        print(count_names(sys.argv[2:]))
    else:
        sys.exit("usage: ui_strings.py --count DIR...")
