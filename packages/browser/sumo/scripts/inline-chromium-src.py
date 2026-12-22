#!/usr/bin/env python3
"""inline-chromium-src.py: turn brave-core's changes to a Chromium file into one Sumo patch.

brave-core changes Chromium two ways: `patches/<path-with-dashes>.patch` (plain diffs) and
`chromium_src/<path>` overrides, files earlier on the include path that #define names and then
#include the original. Sumo has no override mechanism, so this tool writes what the compiler would
see as ordinary source:

  effective = pristine Chromium (HEAD of the tree)
              + brave's .patch for the file, if any
              + the override inlined: its macros applied to the file's code tokens (comments and
                strings untouched), its includes added to the file's include block, its other code
                placed after the include block (code before the original's #include) or at the end
                (code after it). An override that never includes the original replaces the file.
  then, if Sumo already patches the file, a 3-way merge (base = pristine) with Sumo's version.

Usage:
  inline-chromium-src.py --out DIR <chromium-rel-path>...     write DIR/<rel> (+ a status line each)
  inline-chromium-src.py --out DIR --finish <rel>...          DIR/<rel> -> chromium_patches/<rel>
Env: SUMO_BRAVE_CORE (brave-core checkout), SUMO_CHROMIUM_SRC / CHROMIUM_SRC (sumo-paths.sh).

The result is a first draft: read every file, then make the Sumo changes (names, URLs, what is left
out) before --finish. Changed lines are run through the tree's clang-format.
"""
import argparse
import importlib.util
import os
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("remerge", HERE / "remerge-patches.py")
remerge = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(remerge)

BRAVE = Path(os.environ.get("SUMO_BRAVE_CORE") or remerge._layout("SUMO_BRAVE_CORE"))
CHROMIUM = remerge.CHROMIUM
BROWSER = HERE.parents[3]
PATCHES = BROWSER / remerge.PATCH_DIR
CLANG_FORMAT = CHROMIUM / "buildtools/linux64-format/clang-format"

IDENT = re.compile(r"[A-Za-z_]\w*")


# ---------------------------------------------------------------- scanning C++ text

def code_spans(text):
    """Yield (start, end) of code regions: everything outside comments, strings and chars."""
    i, n, start = 0, len(text), 0
    while i < n:
        c = text[i]
        two = text[i:i + 2]
        if two == "//":
            yield start, i
            j = text.find("\n", i)
            i = n if j < 0 else j
            start = i
        elif two == "/*":
            yield start, i
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
            start = i
        elif c == 'R' and text[i + 1:i + 2] == '"' and (i == 0 or not (text[i - 1].isalnum() or text[i - 1] == "_")):
            yield start, i
            m = re.match(r'R"([^()\\\s]{0,16})\(', text[i:])
            if not m:
                i += 1
                continue
            end = text.find(")" + m.group(1) + '"', i)
            i = n if end < 0 else end + len(m.group(1)) + 2
            start = i
        elif c in "\"'":
            if c == "'" and i > 0 and text[i - 1].isalnum():  # digit separator 1'000
                i += 1
                continue
            yield start, i
            j = i + 1
            while j < n and text[j] != c and text[j] != "\n":
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            start = i
        else:
            i += 1
    yield start, n


def balanced_args(text, i):
    """text[i] == '('; return (args list, index after ')')."""
    depth, args, cur, j = 0, [], [], i
    spans = list(code_spans(text[i:]))
    in_code = lambda k: any(s <= k - i < e for s, e in spans)  # noqa: E731
    while j < len(text):
        ch = text[j]
        if in_code(j):
            if ch in "([{":
                depth += 1
                if depth == 1:
                    j += 1
                    continue
            elif ch in ")]}":
                depth -= 1
                if depth == 0:
                    args.append("".join(cur).strip())
                    return args, j + 1
            elif ch == "," and depth == 1:
                args.append("".join(cur).strip())
                cur = []
                j += 1
                continue
        cur.append(ch)
        j += 1
    raise ValueError("unbalanced parentheses")


# ---------------------------------------------------------------- macros

class Macro:
    def __init__(self, name, params, body):
        self.name, self.params, self.body = name, params, body

    def expand(self, args=None):
        if "#" in re.sub(r'"[^"]*"', "", self.body):
            raise ValueError(f"macro {self.name} uses # or ##: inline it by hand")
        if self.params is None:
            return self.body
        out = self.body
        named = [p for p in self.params if p != "..."]
        values = dict(zip(named, args))
        if "..." in self.params:
            out = out.replace("__VA_ARGS__", ", ".join(args[len(named):]))
        if values:
            out = IDENT.sub(lambda m: values.get(m.group(0), m.group(0)), out)
        return out


def apply_macros(text, macros):
    """Single-pass substitution of the macros in code regions of text."""
    if not macros:
        return text
    out, last = [], 0
    spans = list(code_spans(text))
    for s, e in spans:
        pos = s
        while True:
            m = IDENT.search(text, pos, e)
            if not m:
                break
            mac = macros.get(m.group(0))
            if mac is None:
                pos = m.end()
                continue
            if mac.params is None:
                out.append(text[last:m.start()])
                out.append(mac.expand())
                last = pos = m.end()
                continue
            k = m.end()
            while k < len(text) and text[k] in " \t\n":
                k += 1
            if k >= len(text) or text[k] != "(":
                pos = m.end()
                continue
            args, after = balanced_args(text, k)
            out.append(text[last:m.start()])
            out.append(mac.expand(args))
            last = after
            pos = max(after, m.end())
            if after > e:  # the call ran past this code region (a comment inside the args)
                break
    out.append(text[last:])
    return "".join(out)


# ---------------------------------------------------------------- parsing an override

GUARD_RE = re.compile(r"^#(ifndef|define)\s+BRAVE_CHROMIUM_SRC_\w+\s*$")
GUARD_END_RE = re.compile(r"^#endif\s*//\s*BRAVE_CHROMIUM_SRC_\w+\s*$")


def logical_lines(text):
    """Join backslash continuations; return list of logical lines (newlines dropped)."""
    out, cur = [], ""
    for line in text.split("\n"):
        if line.endswith("\\"):
            cur += line[:-1] + "\n"
        else:
            out.append(cur + line)
            cur = ""
    if cur:
        out.append(cur)
    return out


def strip_license(lines):
    i = 0
    if lines and lines[0].startswith("/*"):
        while i < len(lines) and "*/" not in lines[i]:
            i += 1
        i += 1
    elif lines and lines[0].startswith("//"):
        while i < len(lines) and lines[i].startswith("//"):
            i += 1
    return lines[i:]


def parse_override(text, rel):
    lines = strip_license(logical_lines(text))
    lines = [l for l in lines if not GUARD_RE.match(l) and not GUARD_END_RE.match(l)]
    inc = re.compile(r'^#include\s+<' + re.escape(rel) + r'>')
    idx = next((k for k, l in enumerate(lines) if inc.match(l)), None)
    if idx is None:
        return None, lines, [], {}
    pre, post = lines[:idx], lines[idx + 1:]
    macros, pre_code = {}, []
    depth = 0
    for l in pre:
        s = l.strip()
        if re.match(r"#\s*if", s):
            depth += 1
        elif re.match(r"#\s*endif", s):
            depth -= 1
        m = re.match(r"#\s*define\s+([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$", l, re.S)
        if m and depth == 0:
            params = None if m.group(2) is None else [p.strip() for p in m.group(3).split(",") if p.strip()]
            body = re.sub(r"\s*\n\s*", " ", m.group(4)).strip()
            macros[m.group(1)] = Macro(m.group(1), params, body)
        else:
            pre_code.append(l)
    post_code = [l for l in post if not re.match(r"#\s*undef\s+(\w+)", l)
                 or re.match(r"#\s*undef\s+(\w+)", l).group(1) not in macros]
    # Macros used inside other macros' bodies (one level).
    for mac in macros.values():
        mac.body = apply_macros(mac.body, {k: v for k, v in macros.items() if k != mac.name})
    return pre_code, None, post_code, macros


def trim_blank(lines):
    while lines and not lines[0].strip():
        lines = lines[1:]
    while lines and not lines[-1].strip():
        lines = lines[:-1]
    return lines


def drop_mechanism_comments(lines):
    """Comment lines that sit just above a #define/#include/#undef (they explain the override trick)."""
    out, block = [], []
    for l in lines:
        if l.strip().startswith("//"):
            block.append(l)
            continue
        if block and not re.match(r"\s*#\s*(define|include|undef)\b", l) and l.strip():
            out += block
        block = []
        out.append(l)
    return out


def split_includes(lines):
    incs = [l for l in lines if re.match(r"#\s*include\b", l)]
    rest = [l for l in lines if not re.match(r"#\s*include\b", l)]
    return incs, trim_blank(rest)


def include_block_end(text_lines):
    """Index after the last unconditional #include of the file's top include block (or after the guard).

    Conditional blocks (#if ... #endif) inside the include block are skipped over, so an added include
    never lands inside one.
    """
    last, depth, guard = None, 0, None
    for k, l in enumerate(text_lines):
        s = l.strip()
        if guard is None and re.match(r"#ifndef\s+\w+_H_\s*$", s):
            guard = k
            continue
        if re.match(r"#\s*if", s):
            depth += 1
        elif re.match(r"#\s*endif", s):
            depth -= 1
        elif re.match(r"#\s*include\b", s):
            if depth == 0:
                last = k
        elif s and not s.startswith(("#", "//")) and depth == 0:
            break
    if last is not None:
        return last + 1
    for k, l in enumerate(text_lines):
        if re.match(r"#define\s+\w+_H_\s*$", l):
            return k + 1
    return 0


def inline(original, override_text, rel):
    pre, whole, post, macros = parse_override(override_text, rel)
    if whole is not None:  # the override replaces the file
        body = "\n".join(trim_blank(whole)) + "\n"
        g = re.search(r"^#ifndef\s+(\w+_H_)\s*$", original or "", re.M)
        if g:
            body = f"#ifndef {g.group(1)}\n#define {g.group(1)}\n\n{body}\n#endif  // {g.group(1)}\n"
        head = re.match(r"((?://[^\n]*\n)+)\n", original or "")
        return (head.group(0) if head else "") + body
    text = apply_macros(original, macros)
    lines = text.split("\n")
    pre_inc, pre_rest = split_includes(drop_mechanism_comments(pre))
    post_inc, post_rest = split_includes(drop_mechanism_comments(post))
    new_incs = [l for l in pre_inc + post_inc if l not in lines]
    at = include_block_end(lines)
    insert = new_incs + ([""] + pre_rest if pre_rest else [])
    lines[at:at] = insert
    if post_rest:
        end = len(lines)
        while end > 0 and not lines[end - 1].strip():
            end -= 1
        ns = re.match(r"}\s*//\s*namespace\s+(\S+)\s*$", lines[end - 1]) if end > 0 else None
        if (ns and post_rest[0].strip() == f"namespace {ns.group(1)} {{"
                and re.match(r"}\s*//\s*namespace\s+" + re.escape(ns.group(1)) + r"\s*$", post_rest[-1])):
            lines[end - 1:end] = [""] + trim_blank(post_rest[1:-1]) + ["", lines[end - 1]]
        elif rel.endswith(".h") and end > 0 and re.match(r"#endif\s*//\s*\w+_H_", lines[end - 1]):
            lines[end - 1:end - 1] = post_rest + [""]
        else:
            lines[end:end] = [""] + post_rest
    text = "\n".join(lines)
    # `#define Foo virtual Foo` after a return type reads "void virtual Foo(": put virtual first.
    return re.sub(r"^(\s*)([\w:<>,\s*&]+?) virtual (\w+\()", r"\1virtual \2 \3", text, flags=re.M)


# ---------------------------------------------------------------- per file

def brave_patch_path(rel):
    return BRAVE / "patches" / (rel.replace("/", "-") + ".patch")


def changed_lines(a, b):
    import difflib
    out = []
    sm = difflib.SequenceMatcher(a=a.split("\n"), b=b.split("\n"), autojunk=False)
    for tag, _, _, j1, j2 in sm.get_opcodes():
        if tag != "equal" and j2 > j1:
            out.append((j1 + 1, j2))
    return out


def clang_format(text, base, rel):
    if not CLANG_FORMAT.exists() or not rel.endswith((".cc", ".h", ".mm")):
        return text
    ranges = changed_lines(base, text)
    if not ranges:
        return text
    args = [str(CLANG_FORMAT), "--style=file", f"--assume-filename={CHROMIUM / rel}"]
    args += [f"--lines={a}:{b}" for a, b in ranges]
    r = subprocess.run(args, input=text.encode(), capture_output=True, cwd=CHROMIUM)
    return r.stdout.decode() if r.returncode == 0 else text


def effective(rel, skip_patch=()):
    raw = remerge.chromium_blob("HEAD", rel)
    pristine = raw.decode() if raw is not None else None
    cur = raw
    notes = []
    bp = brave_patch_path(rel)
    if bp.exists() and rel not in skip_patch:
        cur = remerge.apply_patch(cur, bp.read_bytes(), rel)
        notes.append("patch")
    ov = BRAVE / "chromium_src" / rel
    text = cur.decode() if cur is not None else ""
    if ov.exists():
        text = inline(text, ov.read_text(), rel)
        notes.append("override")
    if not notes:
        return pristine, None, "brave changes nothing"
    text = clang_format(text, pristine or "", rel)
    sumo = PATCHES / rel
    if sumo.exists():
        mine = remerge.apply_patch(raw, sumo.read_bytes(), rel)
        merged, n = remerge.merge3(mine, raw, text.encode())
        notes.append(f"merged with Sumo's patch, {n} conflict(s)" if n else "merged with Sumo's patch")
        return pristine, merged.decode(), ", ".join(notes)
    return pristine, text, ", ".join(notes)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--finish", action="store_true")
    ap.add_argument("--skip-patch", action="append", default=[], metavar="REL",
                    help="ignore brave's .patch for this file (its override still applies)")
    ap.add_argument("rels", nargs="+")
    a = ap.parse_args()
    rc = 0
    for rel in a.rels:
        out = a.out / rel
        if a.finish:
            if "<<<<<<< " in out.read_text():
                print(f"[inline] {rel}: conflict markers left; not written")
                rc = 1
                continue
            raw = remerge.chromium_blob("HEAD", rel)
            data = out.read_bytes()
            target = PATCHES / rel
            if raw == data:
                target.unlink(missing_ok=True)
                print(f"[inline] {rel}: same as pristine; no patch")
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(remerge.make_patch(raw, data, rel))
            print(f"[inline] {rel}: patch written")
            continue
        try:
            pristine, result, note = effective(rel, a.skip_patch)
        except Exception as e:  # noqa: BLE001
            print(f"[inline] {rel}: FAILED: {e}")
            rc = 1
            continue
        if result is None:
            print(f"[inline] {rel}: {note}")
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(result)
        print(f"[inline] {rel}: {note}")
    return rc


if __name__ == "__main__":
    sys.exit(main())
