#!/usr/bin/env python3
"""sumoize.py: make everything a user or an agent can see say Sumo (rename plan, tier 1).

Applies sumo/rename/rules.yaml to the browser repo (or any checkout of it, e.g. an
upstream BrowserOS commit before a merge, see sync-upstream.sh):

  phrases     exact copy and link replacements
  words       BrowserOS / Browser OS / BrowserOS neo -> Sumo in user-visible text: whole
              words only, never inside identifiers, paths or domains, never in comments
              or copyright/license lines; in Chromium patches only on added lines
  assets      BrowserOS images replaced by Sumo's
  css_tokens  brand colors set in the theme stylesheets
  drop        upstream files Sumo doesn't use, deleted (here and in the sumoized upstream
              before each merge, so a merge never brings them back)
  identifiers tier 2: code names (package scope, ...) replaced as plain text in every tracked
              text file outside identifiers.never (a rule with `regex: true` is a Python regex);
              lockfiles are regenerated, never edited
  paths       tier 2: folder renames, run before every other rule (whose paths name the new
              places); the whole folder moves, untracked files (node_modules, venvs) with it

Idempotent: a second run changes nothing.

  sumoize.py                  rewrite the tree, print counts per rule
  sumoize.py --check          change nothing; exit 1 listing every user-visible BrowserOS
                              left outside the rules' allowlist (and any rule not applied)
  sumoize.py --list           rewrite nothing; print each occurrence the rules would change
  sumoize.py --dist PATH...   check built output (dirs, .crx/.zip, text files; a .pak after
                              tools/grit/pak_util.py extract) for user-visible BrowserOS;
                              exit 1 on any hit outside dist.allow
  --root DIR                  the checkout to work on (default: this repo)
"""
import argparse
import fnmatch
import gzip
import io
import re
import struct
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEFAULT_ROOT = HERE.parents[3]                       # <repo>/packages/browser/sumo/rename
TEXT_EXT = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".html", ".htm", ".css", ".json",
            ".cc", ".h", ".mm", ".cpp", ".c", ".grd", ".grdp", ".xtb", ".py", ".gn", ".gni",
            ".sh", ".yaml", ".yml", ".txt", ".mojom", ".idl", ".pdl", ".xml", ".svg", ".toml",
            ".ps1"}
C_LIKE = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".cc", ".h", ".mm", ".cpp", ".c",
          ".css", ".mojom", ".idl"}
HASH_COMMENT = {".py", ".gn", ".gni", ".sh", ".yaml", ".yml", ".toml", ".ps1"}
MARKUP = {".html", ".htm", ".grd", ".grdp", ".xtb", ".xml", ".svg"}
# Comments that ARE user/agent-visible text: extension API IDL and DevTools protocol PDL
# comments become the descriptions in the generated schemas (and /json/protocol).
DOC_COMMENTS = {".idl", ".pdl"}
LEGAL = re.compile(r"copyright|spdx-license|@license|all rights reserved", re.I)
PATCH_DIR = "packages/browser/chromium_patches/"
# Identifier rules (tier 2) also reach docs and JSONC configs.
IDENT_EXT = TEXT_EXT | {".md", ".mdx", ".jsonc"}
# ... and these files with no extension.
IDENT_NAMES = {".gitignore", ".gitattributes", "Dockerfile", "Makefile"}


def load_rules(path):
    import yaml
    rules = yaml.safe_load(Path(path).read_text())
    words = []
    for w in rules.get("words") or []:
        # Whole word: no identifier, path, package or domain characters on either side.
        # After it, '.' is fine only as punctuation (not BrowserOS.foo / browseros.com) and
        # '-' only in a prose compound ("BrowserOS-generated", never "BrowserOS-Setup").
        pat = re.compile(r"(?<![\w$@/\\.\-])" + re.escape(w["from"])
                         + r"(?![\w$/\\])(?!-[^a-z])(?!\.\w)")
        words.append((w["from"], w["to"], pat))
    allow = [(a["file"], re.compile(a["match"]), a["why"]) for a in rules.get("allow") or []]
    detect = [(re.compile(d["match"]), d["why"], d.get("files") or ["**"])
              for d in rules.get("detect") or []]
    dist_allow = [(re.compile(a["match"]), a["why"]) for a in (rules.get("dist") or {}).get("allow") or []]
    return rules, words, allow, detect, dist_allow


def glob_match(rel, pattern):
    # '**/' may match zero directories; fnmatch's '*' already crosses '/'.
    return fnmatch.fnmatchcase(rel, pattern) or (
        pattern.startswith("**/") and fnmatch.fnmatchcase(rel, pattern[3:]))


def in_scope(rel, scope):
    if not any(glob_match(rel, p) for p in scope["include"]):
        return False
    return not any(glob_match(rel, p) for p in scope.get("exclude") or [])


def scope_files(root, scope):
    """Tracked + untracked-not-ignored files under root that the scope covers."""
    import subprocess
    r = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                       cwd=root, capture_output=True, check=True)
    out = []
    for rel in sorted(set(r.stdout.decode("utf-8", "surrogateescape").split("\0"))):
        if rel and Path(rel).suffix.lower() in TEXT_EXT and in_scope(rel, scope) \
                and (root / rel).is_file():
            out.append(rel)
    return out


# --- comment / context classification -------------------------------------------------

def balanced_quotes(s):
    return all(s.count(q) % 2 == 0 for q in ("'", '"', "`"))


def code_part(line, ext):
    """The line without a trailing // comment (C-like files): only code and strings count."""
    if ext not in C_LIKE or ext in DOC_COMMENTS:
        return line, ""
    i = 0
    while True:
        i = line.find("//", i)
        if i < 0:
            return line, ""
        if (i == 0 or line[i - 1] != ":") and balanced_quotes(line[:i]):
            return line[:i], line[i:]
        i += 2


class Commenter:
    """Line-oriented comment tracker. Conservative: when unsure a line counts as code
    (rewriting a comment is harmless, skipping visible text is not)."""

    def __init__(self, ext):
        self.ext = ext
        self.block = None                            # closing token while inside a block

    def is_comment(self, line):
        if self.ext in DOC_COMMENTS:
            return False
        s = line.strip()
        if self.block:
            if self.block in s:
                self.block = None
            return True
        if self.ext in C_LIKE:
            if s.startswith("//"):
                return True
            for opener in ("/*", "{/*"):
                if s.startswith(opener):
                    if "*/" not in s[len(opener):]:
                        self.block = "*/"
                    return True
            i = line.find(" /*")
            if i >= 0 and balanced_quotes(line[:i]) and "*/" not in line[i:]:
                self.block = "*/"                    # code, then a comment that continues
            return False
        if self.ext in HASH_COMMENT:
            return s.startswith("#") and not s.startswith("#!")
        if self.ext in MARKUP:
            if s.startswith("<!--"):
                if "-->" not in s:
                    self.block = "-->"
                return True
        return False


def allowed(rel, line, allow):
    return next((why for f, rx, why in allow if glob_match(rel, f) and rx.search(line)), None)


def rewrite_text(rel, text, words, allow, detect, stats, found, is_test=False):
    """Apply the word rules to the user-visible lines of one file. Returns the new text.
    `found` collects (rel, lineno, kind, text) for --list/--check."""
    is_patch = rel.startswith(PATCH_DIR)
    ext = Path(rel).suffix.lower()
    lines = text.split("\n")
    com = Commenter(ext)
    detect = [] if is_test else [(rx, why) for rx, why, globs in detect
                                 if any(glob_match(rel, g) for g in globs)]
    for i, line in enumerate(lines):
        if is_patch:
            if line.startswith(("+++", "---", "diff ", "index ", "@@", "new file", "deleted file",
                                "old mode", "new mode", "similarity", "rename ", "Binary")):
                com = Commenter(ext) if line.startswith("diff ") else com
                continue
            if not line or line[0] not in "+- ":
                continue
            body, added = line[1:], line[0] == "+"
        else:
            body, added = line, True
        if com.is_comment(body) or not added or LEGAL.search(body):
            continue
        why = allowed(rel, body, allow)
        code, trailing = code_part(body, ext)
        new = code
        for src, dst, pat in words:
            if pat.search(new):
                if why:
                    found.append((rel, i + 1, f"allowed ({why})", body.strip()))
                    continue
                n = len(pat.findall(new))
                new = pat.sub(dst, new)
                stats[f"word {src}"] = stats.get(f"word {src}", 0) + n
        new += trailing
        if new != body:
            found.append((rel, i + 1, "rewrite", body.strip()))
            lines[i] = (line[0] + new) if is_patch else new
        if not why:
            for rx, dwhy in detect:
                if rx.search(new):
                    found.append((rel, i + 1, f"detect: {dwhy}", new.strip()))
    return "\n".join(lines)


# --- css tokens -------------------------------------------------------------------------

def css_block(text, selector):
    """(start, end) of the body of the first top-level-ish block `selector {`."""
    m = re.search(r"(?m)^\s*" + re.escape(selector) + r"\s*\{", text)
    if not m:
        return None
    depth, i = 1, m.end()
    while i < len(text) and depth:
        depth += {"{": 1, "}": -1}.get(text[i], 0)
        i += 1
    return m.end(), i - 1


def apply_css(text, blocks, rel, problems):
    for selector, props in blocks.items():
        span = css_block(text, selector)
        if not span:
            problems.append(f"css {rel}: block '{selector}' not found (stale rule?)")
            continue
        a, b = span
        body = text[a:b]
        for prop, value in props.items():
            rx = re.compile(r"(?m)^(\s*)" + re.escape(prop) + r"\s*:\s*[^;]*;")
            if not rx.search(body):
                problems.append(f"css {rel}: {selector} {prop} not found (stale rule?)")
                continue
            body = rx.sub(lambda m: f"{m.group(1)}{prop}: {value};", body, count=1)
        text = text[:a] + body + text[b:]
    return text


# --- the tree pass ----------------------------------------------------------------------

def drop_files(root, rules, write):
    """Files (and submodule gitlinks) matching a `drop` glob; deleted when writing."""
    import shutil
    import subprocess
    pats = rules.get("drop") or []
    if not pats:
        return []
    r = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                       cwd=root, capture_output=True, check=True)
    hits = sorted(rel for rel in set(r.stdout.decode("utf-8", "surrogateescape").split("\0"))
                  if rel and any(glob_match(rel, p) for p in pats)
                  and ((root / rel).is_symlink() or (root / rel).is_file()
                       or (root / rel).is_dir()))
    if write:
        for rel in hits:
            path = root / rel
            # A link is removed as a link (rmtree refuses links; never follow one).
            if path.is_symlink() or not path.is_dir():
                path.unlink()
            else:
                shutil.rmtree(path)
            parent = path.parent
            while parent != root and parent.is_dir() and not any(parent.iterdir()):
                parent.rmdir()
                parent = parent.parent
    return hits


def move_paths(root, rules, write):
    """Tier 2: each `paths` rule renames the folder `from` to `to`. Returns the folders moved
    (or, with write off, that would move) and any problem."""
    global HERE
    import subprocess
    moved, problems = [], []
    for r in rules.get("paths") or []:
        src, dst = root / r["from"], root / r["to"]
        if not src.exists():
            continue
        moved.append(r["from"])
        if not write:
            continue
        if dst.exists():
            problems.append(f"paths: both {r['from']} and {r['to']} exist; merge them by hand")
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        src_abs = src.resolve()
        # In a git checkout, git mv: the index follows, so the passes after this one (which list
        # files with git ls-files) still see tracked files that a .gitignore covers. git mv
        # renames the folder itself, so untracked files (node_modules, venvs) move with it.
        r_git = subprocess.run(["git", "mv", r["from"], r["to"]], cwd=root, capture_output=True,
                               text=True) if (root / ".git").exists() else None
        if r_git is None:
            src.rename(dst)
        elif r_git.returncode:
            problems.append(f"paths: git mv {r['from']} {r['to']}: {r_git.stderr.strip()}")
            continue
        if HERE == src_abs or src_abs in HERE.parents:      # this script moved with its folder
            HERE = dst.resolve() / HERE.relative_to(src_abs)
    return moved, problems


# --- tier 2, Chromium layer: code names (research/rename-plan.md "Chromium layer, phase 1") ---

PATH_EXT = re.compile(r"\.(cc|h|mm|m|cpp|c|gn|gni|grd|grdp|pak|idl|mojom|json|ts|js|html|css|svg|"
                      r"png|py|yaml|xtb|plist|exe|dll|release|version|sha1|txt)$")
PATCH_METADATA = {".features.yaml", ".store.yaml", "features.yaml", "store.yaml"}
STRING_LIT = re.compile(r'"(?:[^"\\\n]|\\.)*"|\'(?:[^\'\\\n]|\\.)*\'')


def _is_value(literal, conf):
    """A string literal that holds a stored or protocol value: one token (no spaces) and not a
    path. Prose (log lines, messages), paths and `renamed_values` (names renamed on both sides
    of their contract at once, e.g. the extension API) are code text and get renamed."""
    body = literal[1:-1]
    if any(c.isspace() for c in body) or conf["renamed_values"].search(body):
        return False
    return not (("/" in body and "://" not in body) or "\\" in body or PATH_EXT.search(body))


def _file_ext(rel):
    """The patched file's extension for a patch (patches are named like the file they change)."""
    return Path(rel).suffix.lower()


VALUE_TOKEN = re.compile(r"[\w.:-]+")


def _value_tokens(root, rels, conf):
    """The values (see _is_value) in a block's `values` files. Each also keeps its spelling
    outside a string literal (a switch named in a log line, an i18n key in a template, a pref
    key in a comment) and in every other block (the other side of the contract: the agent
    reads what the browser writes). Not a value here: a bare product name (a word in prose),
    a token with '::' or an initial capital (a class or a constant: code)."""
    srcs = [s for s, _ in conf["rename"]]
    tokens = set()
    for rel in rels:
        if _file_ext(rel) not in conf["values"] or not (root / rel).is_file():
            continue
        is_patch = rel.startswith(PATCH_DIR) and Path(rel).name not in PATCH_METADATA
        for line in (root / rel).read_text(encoding="utf-8", errors="replace").split("\n"):
            if (is_patch and not line.startswith("+")) or LEGAL.search(line):
                continue
            for m in STRING_LIT.finditer(line):
                if not _is_value(m.group(0), conf):
                    continue
                for tok in VALUE_TOKEN.findall(m.group(0)[1:-1]):
                    tok = tok.strip(".:-")
                    if (tok and tok not in srcs and any(s in tok for s in srcs)
                            and "::" not in tok and not tok[0].isupper()):
                        tokens.add(tok)
    return tokens


def _token_keep(tokens):
    """One regex that keeps each value token as a whole token."""
    if not tokens:
        return []
    alt = "|".join(re.escape(x) for x in sorted(tokens, key=len, reverse=True))
    # Not inside a longer name, a path (a/b) or a file name (name.ext; a member call is not one).
    return [re.compile(r"(?<!\w)(?<![\w.-]/)(?:" + alt + r")(?![\w-])(?!" + PATH_EXT.pattern[:-1] + r"\b)")]


def code_names_rewrite(line, ext, conf, keep, counts):
    """Rename code names in one line. Kept: `keep` regexes, and in `values` files every string
    literal that holds a value (pref keys, switches, JSON keys, on-disk names: _is_value)."""
    if LEGAL.search(line):
        return line
    spans = [m.span() for k in keep for m in k.finditer(line)]
    if ext in conf["values"]:
        spans += [m.span() for m in STRING_LIT.finditer(line) if _is_value(m.group(0), conf)]
    out, i = [], 0
    for a, b in sorted(spans) + [(len(line), len(line))]:
        if a < i:
            out.append(line[i:b] if b > i else "")
            i = max(i, b)
            continue
        seg = line[i:a]
        for src, dst in conf["rename"]:
            n = seg.count(src)
            if n:
                seg = seg.replace(src, dst)
                counts[src] = counts.get(src, 0) + n
        out.append(seg)
        out.append(line[a:b])
        i = b
    return "".join(out)


def code_names_pass(root, rules, write, stats, found, changed, problems):
    """Tier 2: file and folder names, then identifiers, by rule; one block per part of the
    tree (`code_names` is a block or a list of blocks). A value kept in any block is kept in
    all of them, so the two sides of a stored or protocol value keep one spelling."""
    import subprocess
    blocks = rules.get("code_names") or []
    confs = []
    for raw in [blocks] if isinstance(blocks, dict) else blocks:
        conf = dict(raw)
        conf["values"] = set(conf.get("values") or [])
        conf["rename"] = [tuple(x) for x in conf["rename"]]
        conf["renamed_values"] = re.compile(conf.get("renamed_values") or "(?!)")
        confs.append(conf)

    def listed(conf):
        r = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                           cwd=root, capture_output=True, check=True)
        return sorted(rel for rel in set(r.stdout.decode("utf-8", "surrogateescape").split("\0"))
                      if rel and any(glob_match(rel, g) for g in conf["scope"])
                      and not any(glob_match(rel, g) for g in conf.get("exclude") or []))

    shared = set()
    for conf in confs:
        shared |= _value_tokens(root, listed(conf), conf)
    for conf in confs:
        _code_names_block(root, conf, lambda c=conf: listed(c), shared, write, stats, found,
                          changed, problems)
    exts = set().union(*(c["values"] for c in confs))
    for conf in confs:
        _check_kept_values(root, conf, listed(conf), shared, exts, problems)


def _check_kept_values(root, conf, rels, shared, exts, problems):
    """A kept value must not also be written renamed (the other side of its contract would
    no longer match): fail on a whole token that is the renamed form of a kept value, or of a
    name in it (`browserosOnboarding` of `browserosOnboarding.receiveState`). Looked for as
    the keep finds values: in code files (`values` extensions of any block), not in a path
    or a file name (`sumo/metrics/sumo_metrics.h` is a code name, not the traffic annotation
    `browseros_metrics`)."""
    srcs = [s for s, _ in conf["rename"]]
    forms = {}
    for tok in shared:
        for part in {tok, *re.split(r"[.:]", tok)}:
            if part in srcs or not any(s in part for s in srcs):
                continue
            new = part
            for src, dst in conf["rename"]:
                new = new.replace(src, dst)
            if new != part:
                forms[new] = tok
    if not forms:
        return
    rx = re.compile(r"(?<![\w-])(?<![\w.-]/)(?:"
                    + "|".join(re.escape(f) for f in sorted(forms, key=len, reverse=True))
                    + r")(?![\w-])(?!" + PATH_EXT.pattern[:-1] + r"\b)")
    for rel in rels:
        p = root / rel
        if _file_ext(rel) not in exts or not p.is_file() or p.is_symlink():
            continue
        try:
            text = p.read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            continue
        is_patch = rel.startswith(PATCH_DIR) and Path(rel).name not in PATCH_METADATA
        for n, line in enumerate(text.split("\n"), 1):
            if is_patch and not line.startswith("+"):
                continue
            for m in rx.finditer(line):
                problems.append(f"contract: {rel}:{n}: {m.group(0)} is the renamed form of the kept value "
                                f"{forms[m.group(0)]} (rename both sides, or keep this one)")


def _code_names_block(root, conf, listed, shared, write, stats, found, changed, problems):
    import subprocess
    keep = [re.compile(k) for k in conf.get("keep") or []]

    # 1. Paths: the same renames on file and folder names (no `keep`: a path is a code name),
    # by git mv, so the index follows (ignored tracked files too).
    for rel in listed():
        if not (root / rel).exists() and not (root / rel).is_symlink():
            continue                  # dropped by the `drop` rule (still in the index)
        new = code_names_rewrite(rel, "", conf, [], {})
        if new == rel:
            continue
        changed.append(rel)
        found.append((rel, 0, "code path", f"-> {new}"))
        stats["code path"] = stats.get("code path", 0) + 1
        if not write:
            continue
        if (root / new).exists():
            problems.append(f"code_names: {new} exists; {rel} not moved")
            continue
        (root / new).parent.mkdir(parents=True, exist_ok=True)
        r = subprocess.run(["git", "mv", rel, new], cwd=root, capture_output=True, text=True)
        if r.returncode:
            problems.append(f"code_names: git mv {rel}: {r.stderr.strip()}")
            continue
        parent = (root / rel).parent
        while parent != root and parent.is_dir() and not any(parent.iterdir()):
            parent.rmdir()
            parent = parent.parent

    # 2. Content. Patches: only added lines and the diff header paths (Chromium's own lines
    # never contain these names); other files: every line.
    counts = {}
    rels = listed()
    keep = keep + _token_keep(shared)
    for rel in rels:
        p = root / rel
        if not p.is_file() or p.is_symlink():
            continue
        try:
            text = p.read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            continue
        is_patch = rel.startswith(PATCH_DIR) and Path(rel).name not in PATCH_METADATA
        ext = _file_ext(rel)
        lines = text.split("\n")
        for n, line in enumerate(lines):
            if is_patch and not (line.startswith("+") or line.startswith("diff --git ")
                                 or line.startswith("--- a/")):
                continue
            head = is_patch and (line.startswith("+++ ") or line.startswith("diff --git ")
                                 or line.startswith("--- a/"))
            body = line if head or not is_patch else line[1:]
            new = code_names_rewrite(body, "" if head else ext, conf, [] if head else keep, counts)
            lines[n] = new if head or not is_patch else "+" + new
        new_text = "\n".join(lines)
        if new_text != text:
            if rel not in changed:
                changed.append(rel)
            if write:
                p.write_bytes(new_text.encode("utf-8"))
    for src, n in counts.items():
        stats[f"code name {src}"] = stats.get(f"code name {src}", 0) + n
        found.append(("(chromium layer)", 0, "code name", f"{src} ({n})"))


def identifier_pass(root, rules, write, stats, found, changed):
    """Tier 2: each identifiers rule replaces `from` with `to` as plain text in every tracked
    text file outside `identifiers.never` (lockfiles, licenses, the rules themselves)."""
    import subprocess
    conf = rules.get("identifiers") or {}
    pairs = [(re.compile(r["from"]) if r.get("regex") else r["from"], r["to"])
             for r in conf.get("rules") or []]
    if not pairs:
        return
    never = conf.get("never") or []
    r = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                       cwd=root, capture_output=True, check=True)
    for rel in sorted(set(r.stdout.decode("utf-8", "surrogateescape").split("\0"))):
        if not rel or (Path(rel).suffix.lower() not in IDENT_EXT and Path(rel).name not in IDENT_NAMES) or any(glob_match(rel, g) for g in never):
            continue
        p = root / rel
        if not p.is_file() or p.is_symlink():
            continue
        raw = p.read_bytes()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue
        new = text
        for src, dst in pairs:
            if isinstance(src, str):
                n = new.count(src)
                new = new.replace(src, dst) if n else new
                name = src
            else:
                new, n = src.subn(dst, new)
                name = src.pattern
            if n:
                stats[f"identifier {name}"] = stats.get(f"identifier {name}", 0) + n
                found.append((rel, 0, "identifier", f"{name} -> {dst} ({n})"))
        if new != text:
            if rel not in changed:
                changed.append(rel)
            if write:
                p.write_bytes(new.encode("utf-8"))


def sumoize(root, rules_path, write):
    rules, words, allow, detect, _ = load_rules(rules_path)
    stats, found, problems, changed = {}, [], [], []
    moved, problems[:0] = move_paths(root, rules, write)
    for rel in moved:
        found.append((rel, 0, "path", "folder renamed"))
    if moved:
        stats["paths"] = len(moved)
        changed.extend(moved)
    dropped = drop_files(root, rules, write)
    for rel in dropped:
        found.append((rel, 0, "drop", "upstream file Sumo doesn't use"))
    if dropped:
        stats["drop"] = len(dropped)
        changed.extend(dropped)
    files = scope_files(root, rules["scope"])
    phrases_by_file = {}
    for ph in rules.get("phrases") or []:
        phrases_by_file.setdefault(ph["file"], []).append(ph)
    css_by_file = {}
    for rule in rules.get("css_tokens") or []:
        for f in rule["files"]:
            css_by_file.setdefault(f, []).append(rule["blocks"])
    for f in set(phrases_by_file) | set(css_by_file):
        if not (root / f).is_file():
            problems.append(f"{f}: missing (rule for a file upstream removed or renamed?)")
    for rel in sorted(set(files) | {f for f in set(phrases_by_file) | set(css_by_file)
                                    if (root / f).is_file()}):
        p = root / rel
        raw = p.read_bytes()
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            continue
        new = text
        for ph in phrases_by_file.get(rel, []):
            if ph["from"] in new:
                if rel.startswith(PATCH_DIR) and ph["from"].count("\n") != ph["to"].count("\n"):
                    problems.append(f"phrase in {rel} changes the line count (breaks the patch hunk)")
                    continue
                new = new.replace(ph["from"], ph["to"])
                stats["phrase"] = stats.get("phrase", 0) + 1
                found.append((rel, 0, "phrase", ph["from"].splitlines()[0][:80]))
            elif ph["to"] not in new:
                problems.append(f"phrase in {rel}: neither old nor new text found (stale rule?): "
                                f"{ph['from'].splitlines()[0][:60]!r}")
        for blocks in css_by_file.get(rel, []):
            before = new
            new = apply_css(new, blocks, rel, problems)
            if new != before:
                stats["css"] = stats.get("css", 0) + 1
                found.append((rel, 0, "css tokens", ", ".join(sorted(blocks))))
        if rel in files:
            is_test = any(glob_match(rel, g) for g in rules.get("tests") or [])
            new = rewrite_text(rel, new, words, allow, detect, stats, found, is_test)
        if new != text:
            changed.append(rel)
            if write:
                p.write_text(new, encoding="utf-8") if raw.count(b"\r\n") == 0 else \
                    p.write_bytes(new.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8"))
    for a in rules.get("assets") or []:
        dest, src = root / a["dest"], HERE / a["source"]
        if not src.is_file():
            problems.append(f"asset source missing: {src}")
            continue
        if not dest.exists():
            problems.append(f"asset {a['dest']}: missing (stale rule?)")
            continue
        if dest.read_bytes() != src.read_bytes():
            changed.append(a["dest"])
            stats["asset"] = stats.get("asset", 0) + 1
            found.append((a["dest"], 0, "asset", f"<- {a['source']}"))
            if write:
                dest.write_bytes(src.read_bytes())
    code_names_pass(root, rules, write, stats, found, changed, problems)
    identifier_pass(root, rules, write, stats, found, changed)
    image_problems = check_images(root, rules)
    if write:
        err = biome_format(root, changed)
        if err:
            problems.append(err)
    return files, changed, stats, found, problems, image_problems


# --- formatting -------------------------------------------------------------------------

AGENT_DIR = "packages/agent/"
BIOME_EXT = {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css"}


def biome_format(root, changed):
    """Re-run the agent monorepo's formatter (Biome) on the files the rules changed: a
    shorter name can let a wrapped line fit, a renamed import can move in the sorted import
    list, and the tree must stay lint-clean (format + organize imports; the linter is off). Uses this
    checkout's Biome, else the one of the repo this script lives in (an upstream worktree
    has no node_modules), with the checkout's own biome.json."""
    files = [c[len(AGENT_DIR):] for c in changed
             if c.startswith(AGENT_DIR) and Path(c).suffix in BIOME_EXT and (root / c).is_file()]
    if not files:
        return None
    import subprocess
    for base in (root, DEFAULT_ROOT):
        biome = base / AGENT_DIR / "node_modules/.bin/biome"
        if biome.exists():
            r = subprocess.run([str(biome), "check", "--write", "--linter-enabled=false",
                                "--no-errors-on-unmatched",
                                "--files-ignore-unknown=true", *files],
                               cwd=root / AGENT_DIR, capture_output=True, text=True)
            return None if r.returncode == 0 else f"biome format failed: {r.stderr.strip()[-400:]}"
    return "biome not found (run bun install in packages/agent); formatting skipped"


# --- images -----------------------------------------------------------------------------

def browseros_image_hashes(rules):
    """sha256 -> where it came from, for images that must never ship: BrowserOS's own
    (images.browseros: "upstream <path>") and Sumo's retired art (images.retired: "retired <path>")."""
    img = rules.get("images") or {}
    out = {}
    for key, label in (("browseros", "upstream"), ("retired", "retired")):
        f = HERE / img.get(key, "")
        if not img.get(key) or not f.is_file():
            continue
        for line in f.read_text().splitlines():
            if line and not line.startswith("#"):
                h, path = line.split(None, 1)
                out[h] = f"{label} {path}"
    return out


def check_images(root, rules):
    """Shipped images that are byte-identical to a banned image: BrowserOS's or Sumo's retired art (outside images.allow)."""
    import hashlib
    import subprocess
    img = rules.get("images") or {}
    known = browseros_image_hashes(rules)
    allow = [a["file"] for a in img.get("allow") or []]
    r = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
                       cwd=root, capture_output=True, check=True)
    bad = []
    for rel in r.stdout.decode("utf-8", "surrogateescape").split("\0"):
        if not rel or not any(glob_match(rel, g) for g in img.get("shipped") or []) \
                or any(glob_match(rel, g) for g in allow) or not (root / rel).is_file():
            continue
        h = hashlib.sha256((root / rel).read_bytes()).hexdigest()
        if h in known:
            bad.append(f"Banned image shipped: {rel} (same bytes as {known[h]})")
    return bad


# --- built output -----------------------------------------------------------------------

DIST_TEXT = {".js", ".mjs", ".html", ".htm", ".css", ".json", ".txt", ".xml", ".svg", ""}


def dist_items(path, explicit=True):
    """(name, bytes, is_text) of each resource in a built output: a directory (its files),
    a .crx/.zip, a file, or (named explicitly) a binary such as the Bun-compiled agent
    server, whose bundled JavaScript is plain text inside the executable."""
    p = Path(path)
    if p.is_dir():
        for f in sorted(p.rglob("*")):
            if f.is_file():
                yield from dist_items(f, explicit=False)
    elif p.suffix in (".crx", ".zip"):
        data = p.read_bytes()
        if data[:4] == b"Cr24":                      # CRX3: magic, version, header length
            data = data[12 + struct.unpack_from("<I", data, 8)[0]:]
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for name in z.namelist():
                yield f"{p}!{name}", z.read(name), Path(name).suffix.lower() in DIST_TEXT
    elif p.suffix == ".gz":                          # the assistant's code, packed
        yield f"{p}!", gzip.decompress(p.read_bytes()), True
    else:
        yield str(p), p.read_bytes(), p.suffix.lower() in DIST_TEXT or explicit


def check_dist(paths, rules_path):
    import hashlib
    rules, words, _, detect, dist_allow = load_rules(rules_path)
    known = browseros_image_hashes(rules)
    # Built code has no reliable comment structure, so any whole-word product name or
    # BrowserOS link counts, unless a dist.allow pattern explains it.
    pats = [(pat, f"'{src}'") for src, _, pat in words] + [(rx, why) for rx, why, _ in detect]
    hits, scanned = [], 0
    for path in paths:
        for name, blob, is_text in dist_items(path):
            scanned += 1
            h = hashlib.sha256(blob).hexdigest()
            if h in known:
                hits.append((name, "Banned image", f"same bytes as {known[h]}"))
            if not is_text:
                continue
            text = blob.decode("utf-8") if blob.isascii() else blob.decode("utf-8", "replace") \
                if not name.endswith(".exe") else blob.decode("latin-1")
            for pat, why in pats:
                for m in pat.finditer(text):
                    ctx = text[max(0, m.start() - 70):m.end() + 70].replace("\n", " ")
                    if any(rx.search(ctx) for rx, _ in dist_allow):
                        continue
                    hits.append((name, why, ctx))
    return scanned, hits


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--root", default=str(DEFAULT_ROOT))
    ap.add_argument("--rules", default=str(HERE / "rules.yaml"))
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--dist", nargs="+", metavar="PATH")
    ap.add_argument("-q", "--quiet", action="store_true")
    a = ap.parse_args()

    if a.dist:
        scanned, hits = check_dist(a.dist, a.rules)
        for name, why, ctx in hits[:200]:
            print(f"FOUND {why} in {name}: ...{ctx}...")
        print(f"[sumoize] dist: {scanned} resources scanned, {len(hits)} user-visible "
              f"BrowserOS hit(s)")
        sys.exit(1 if hits else 0)

    root = Path(a.root).resolve()
    write = not (a.check or a.list)
    files, changed, stats, found, problems, image_problems = sumoize(root, a.rules, write)
    for p in image_problems:
        print(f"[sumoize] {'FAIL' if a.check else 'WARNING'}: {p} (run make-icons.py or add an assets rule)")
    if a.list or a.check:
        for rel, ln, kind, txt in found:
            if a.check and kind.startswith("allowed"):
                continue
            print(f"{rel}:{ln}: [{kind}] {txt[:160]}")
    broken = [p for p in problems if p.startswith("contract: ")]
    for p in problems:
        print(f"[sumoize] {'FAIL' if p in broken else 'WARNING'}: {p}")
    summary = ", ".join(f"{k}: {v}" for k, v in sorted(stats.items())) or "nothing to change"
    if a.check:
        bad = (len(changed) + sum(1 for f in found if f[2].startswith("detect")) + len(image_problems)
               + len(broken))
        print(f"[sumoize] check: {len(files)} files in scope; {len(changed)} not sumoized "
              f"({summary}); {sum(1 for f in found if f[2].startswith('detect'))} detector hit(s); "
              f"{len(image_problems)} banned image(s)")
        sys.exit(1 if bad else 0)
    if not a.quiet or changed:
        verb = "would change" if a.list else "changed"
        print(f"[sumoize] {len(files)} files in scope; {verb} {len(changed)} ({summary})")
    if broken:
        sys.exit(1)


if __name__ == "__main__":
    main()
