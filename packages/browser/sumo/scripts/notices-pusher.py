#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""notices-pusher.py — a test feed for Sumo notifications (the bottom-right popup).

It serves the catalog Sumo reads, at http://127.0.0.1:8770/catalog.json, and a small page at
http://127.0.0.1:8770/ to write a notice (title, text, link, an optional thumbnail) and push it.
Start Sumo with --sumo-notices-url=http://127.0.0.1:8770/catalog.json and a pushed notice shows
within a few seconds, once (the test feed skips the every-few-days rate; each notice still shows
once per profile). Without that switch Sumo reads only the official, signed catalog.

  notices-pusher.py serve [--port 8770]           the feed and the page (Ctrl-C stops it)
  notices-pusher.py push --text T --link URL [--title T] [--image FILE] [--kind news|update|product]
                         [--version V] [--id ID]  add a notice (the server picks it up at once)
  notices-pusher.py repush ID                     the same notice again, under a new id (so it shows again)
  notices-pusher.py list | remove ID | clear

The catalog lives in --dir (default ~/.cache/sumo/notices-pusher/catalog.json). For the official
feed the same file is signed and published with release/publish_update.py notices.
"""
import argparse
import base64
import datetime as dt
import html
import io
import json
import os
import re
import secrets
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

DEFAULT_DIR = Path.home() / ".cache" / "sumo" / "notices-pusher"
KINDS = ("news", "update", "product")
MAX_IMAGE = 64 * 1024     # bytes, as the browser accepts (sumo_notices_catalog.h)
MAX_TITLE, MAX_TEXT = 80, 200
LOCK = threading.Lock()


def catalog_path(d: Path) -> Path:
    return d / "catalog.json"


def load(d: Path) -> dict:
    p = catalog_path(d)
    if not p.exists():
        return {"notices": []}
    return json.loads(p.read_text())


def save(d: Path, cat: dict):
    d.mkdir(parents=True, exist_ok=True)
    tmp = catalog_path(d).with_suffix(".tmp")
    tmp.write_text(json.dumps(cat, indent=2) + "\n")
    tmp.replace(catalog_path(d))


def image_data_url(raw: bytes) -> str:
    """A thumbnail as a data: URL: 100x100 PNG when Pillow is there, else the file as it is."""
    try:
        from PIL import Image
        img = Image.open(io.BytesIO(raw)).convert("RGBA")
        side = min(img.size)
        left, top = (img.width - side) // 2, (img.height - side) // 2
        img = img.crop((left, top, left + side, top + side)).resize((100, 100), Image.LANCZOS)
        out = io.BytesIO()
        img.save(out, "PNG", optimize=True)
        raw, mime = out.getvalue(), "image/png"
    except ImportError:
        mime = ("image/png" if raw[:8] == b"\x89PNG\r\n\x1a\n" else
                "image/jpeg" if raw[:3] == b"\xff\xd8\xff" else
                "image/gif" if raw[:4] == b"GIF8" else
                "image/webp" if raw[8:12] == b"WEBP" else None)
        if not mime:
            raise ValueError("not a PNG, JPEG, GIF or WebP image")
    if len(raw) > MAX_IMAGE:
        raise ValueError(f"image is {len(raw)} bytes; at most {MAX_IMAGE}")
    return f"data:{mime};base64," + base64.b64encode(raw).decode()


def make_notice(title="", text="", link="", kind="news", image="", version="", nid="") -> dict:
    title, text, link = title.strip(), text.strip(), link.strip()
    if not (title or text):
        raise ValueError("a title or a text is needed")
    if len(title) > MAX_TITLE or len(text) > MAX_TEXT:
        raise ValueError(f"title at most {MAX_TITLE} characters, text at most {MAX_TEXT}")
    if not re.match(r"^https?://", link):
        raise ValueError("the link must start with https:// (or http://)")
    if kind not in KINDS:
        raise ValueError(f"kind is one of {KINDS}")
    if kind == "update" and not version:
        raise ValueError("an update notice needs the version it announces")
    nid = nid or "n-" + dt.datetime.now().strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(2)
    if not re.match(r"^[A-Za-z0-9._-]{1,64}$", nid):
        raise ValueError("id: letters, digits, . _ - (at most 64)")
    n = {"id": nid, "kind": kind, "title": title, "text": text, "link": link}
    if image:
        if not image.startswith("data:image/"):
            raise ValueError("image must be a data:image/... URL")
        if len(base64.b64decode(image.split(",", 1)[1])) > MAX_IMAGE:
            raise ValueError(f"image larger than {MAX_IMAGE} bytes")
        n["image"] = image
    if version:
        n["version"] = version
    return n


def add(d: Path, n: dict):
    with LOCK:
        cat = load(d)
        if any(x["id"] == n["id"] for x in cat["notices"]):
            raise ValueError(f"id {n['id']} is already in the catalog")
        cat["notices"].append(n)
        save(d, cat)


def repush(d: Path, nid: str) -> dict:
    """The notice `nid` again, under a new id: Sumo shows each id once, so a new id shows it again. It replaces
    the old entry, so the list does not grow."""
    with LOCK:
        cat = load(d)
        old = next((x for x in cat["notices"] if x["id"] == nid), None)
        if old is None:
            raise ValueError(f"no notice {nid} in the catalog")
        n = make_notice(old.get("title", ""), old.get("text", ""), old.get("link", ""), old.get("kind", "news"),
                        old.get("image", ""), old.get("version", ""))
        cat["notices"] = [x for x in cat["notices"] if x["id"] != nid] + [n]
        save(d, cat)
    return n


PAGE = """<!doctype html><meta charset="utf-8"><title>Sumo notices — test pusher</title>
<style>
 body{{font:14px/1.45 system-ui,sans-serif;max-width:640px;margin:32px auto;color:#1b1f27;padding:0 16px}}
 h1{{font-size:20px;margin:0 0 4px}} p.sub{{color:#5b6473;margin:0 0 20px}}
 label{{display:block;font-weight:600;margin:12px 0 4px}}
 input,textarea,select{{width:100%;box-sizing:border-box;padding:8px;border:1px solid #c9ced8;border-radius:8px;font:inherit}}
 button{{background:#2E6DDF;color:#fff;border:0;border-radius:8px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer;margin-top:16px}}
 button.ghost{{background:none;color:#2E6DDF;padding:0;margin:0}}
 .row{{display:flex;gap:12px;align-items:center;border-top:1px solid #e3e6ec;padding:10px 0}}
 .row img{{width:50px;height:50px;border-radius:6px;object-fit:cover}}
 .row .t{{flex:1}} .meta{{color:#5b6473;font-size:12px}} #msg{{margin-top:12px;font-weight:600}}
</style>
<h1>Sumo notices — test pusher</h1>
<p class="sub">Sumo started with <code>--sumo-notices-url={feed}</code> shows a pushed notice within a few seconds, once.</p>
<form id="f">
 <label>Title</label><input name="title" maxlength="{mt}" placeholder="New Sumo update">
 <label>Text</label><textarea name="text" rows="2" maxlength="{mx}" placeholder="Download it today: faster Tor and a new Shields icon."></textarea>
 <label>Link</label><input name="link" placeholder="https://amplifiedarchitect.com/sumo" required>
 <label>Thumbnail (optional)</label><input name="image" type="file" accept="image/png,image/jpeg,image/gif,image/webp">
 <div id="kept" style="display:none;margin-top:6px"><img id="keptimg" style="width:50px;height:50px;border-radius:6px;vertical-align:middle">
  <span class="meta">the picture of the notice being edited</span> <button type="button" class="ghost" onclick="dropKept()">Remove picture</button></div>
 <label>Kind</label><select name="kind"><option>news</option><option>product</option><option>update</option></select>
 <label>Version (update only: shown to an older Sumo)</label><input name="version" placeholder="155.0.7826.0.4">
 <button>Push</button><div id="msg"></div>
</form>
<h1 style="margin-top:28px">In the catalog</h1>
{rows}
<script>
const f = document.getElementById('f'), msg = document.getElementById('msg');
function thumb(file) {{
  return new Promise((ok, bad) => {{
    if (!file) return ok('');
    const img = new Image();
    img.onload = () => {{
      const c = document.createElement('canvas'); c.width = c.height = 100;
      const s = Math.min(img.width, img.height);
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 100, 100);
      ok(c.toDataURL('image/png'));
    }};
    img.onerror = () => bad(new Error('not an image'));
    img.src = URL.createObjectURL(file);
  }});
}}
f.onsubmit = async (e) => {{
  e.preventDefault();
  const d = new FormData(f);
  try {{
    const body = {{title: d.get('title'), text: d.get('text'), link: d.get('link'), kind: d.get('kind'),
                  version: d.get('version'), image: d.get('image').size ? await thumb(d.get('image')) : keptImage}};
    const r = await fetch('/push', {{method: 'POST', body: JSON.stringify(body)}});
    const t = await r.text();
    if (!r.ok) throw new Error(t);
    location.reload();
  }} catch (err) {{ msg.textContent = err.message; msg.style.color = '#c0392b'; }}
}};
async function removeNotice(id) {{ await fetch('/remove?id=' + encodeURIComponent(id), {{method: 'POST'}}); location.reload(); }}
async function pushAgain(id) {{
  const r = await fetch('/repush?id=' + encodeURIComponent(id), {{method: 'POST'}});
  if (!r.ok) {{ msg.textContent = await r.text(); msg.style.color = '#c0392b'; return; }}
  location.reload();
}}
let keptImage = '';
function dropKept() {{ keptImage = ''; document.getElementById('kept').style.display = 'none'; }}
function editNotice(n) {{
  for (const k of ['title', 'text', 'link', 'kind', 'version']) f.elements[k].value = n[k] || (k === 'kind' ? 'news' : '');
  f.elements.image.value = '';
  keptImage = n.image || '';
  document.getElementById('keptimg').src = keptImage;
  document.getElementById('kept').style.display = keptImage ? 'block' : 'none';
  msg.textContent = 'Loaded: change it and Push (a new notice; the old one stays in the list).'; msg.style.color = '#5b6473';
  window.scrollTo(0, 0);
}}
</script>"""


def rows_html(cat: dict) -> str:
    if not cat["notices"]:
        return '<p class="sub">Nothing pushed yet.</p>'
    out = []
    for n in reversed(cat["notices"]):
        img = f'<img src="{html.escape(n["image"])}" alt="">' if n.get("image") else ""
        out.append(
            f'<div class="row">{img}<div class="t"><b>{html.escape(n.get("title", ""))}</b><br>'
            f'{html.escape(n.get("text", ""))}<div class="meta">{html.escape(n["id"])} · {n["kind"]} · '
            f'{html.escape(n["link"])}</div></div>'
            f'<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end">'
            f'<button class="ghost" onclick="pushAgain({html.escape(json.dumps(n["id"]))})">Push again</button>'
            f'<button class="ghost" onclick="editNotice({html.escape(json.dumps(n))})">Edit</button>'
            f'<button class="ghost" onclick="removeNotice({html.escape(json.dumps(n["id"]))})">Remove</button></div></div>')
    return "\n".join(out)


def make_handler(d: Path, feed: str):
    class H(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            if not self.path.startswith("/catalog.json"):   # Sumo reads it every 5 s
                sys.stderr.write("[pusher] " + fmt % args + "\n")

        def send(self, code, body: bytes, ctype="text/plain; charset=utf-8"):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            path = urlparse(self.path).path
            if path == "/catalog.json":
                with LOCK:
                    body = json.dumps(load(d), indent=2).encode()
                return self.send(200, body, "application/json")
            if path == "/":
                page = PAGE.format(feed=html.escape(feed), mt=MAX_TITLE, mx=MAX_TEXT, rows=rows_html(load(d)))
                return self.send(200, page.encode(), "text/html; charset=utf-8")
            self.send(404, b"not found")

        def do_POST(self):
            # The page's own requests only: a page on another site cannot push here.
            origin = self.headers.get("Origin")
            if origin and urlparse(origin).hostname not in ("127.0.0.1", "localhost"):
                return self.send(403, b"forbidden")
            url = urlparse(self.path)
            try:
                if url.path == "/push":
                    data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                    n = make_notice(data.get("title", ""), data.get("text", ""), data.get("link", ""),
                                    data.get("kind", "news"), data.get("image", ""), data.get("version", ""))
                    add(d, n)
                    sys.stderr.write(f"[pusher] pushed {n['id']}\n")
                    return self.send(200, n["id"].encode())
                if url.path == "/repush":
                    n = repush(d, parse_qs(url.query).get("id", [""])[0])
                    sys.stderr.write(f"[pusher] pushed again as {n['id']}\n")
                    return self.send(200, n["id"].encode())
                if url.path == "/remove":
                    nid = parse_qs(url.query).get("id", [""])[0]
                    with LOCK:
                        cat = load(d)
                        cat["notices"] = [x for x in cat["notices"] if x["id"] != nid]
                        save(d, cat)
                    return self.send(200, b"removed")
            except (ValueError, KeyError) as e:
                return self.send(400, str(e).encode())
            self.send(404, b"not found")

    return H


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dir", type=Path, default=DEFAULT_DIR)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("serve")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8770)
    s = sub.add_parser("push")
    s.add_argument("--title", default="")
    s.add_argument("--text", default="")
    s.add_argument("--link", required=True)
    s.add_argument("--image")
    s.add_argument("--kind", default="news", choices=KINDS)
    s.add_argument("--version", default="")
    s.add_argument("--id", default="")
    s = sub.add_parser("repush")
    s.add_argument("id")
    sub.add_parser("list")
    s = sub.add_parser("remove")
    s.add_argument("id")
    sub.add_parser("clear")
    a = ap.parse_args(argv)

    try:
        if a.cmd == "serve":
            feed = f"http://{a.host}:{a.port}/catalog.json"
            srv = ThreadingHTTPServer((a.host, a.port), make_handler(a.dir, feed))
            print(f"[pusher] feed {feed}\n[pusher] page http://{a.host}:{a.port}/\n"
                  f"[pusher] catalog {catalog_path(a.dir)}", flush=True)
            try:
                srv.serve_forever()
            except KeyboardInterrupt:
                pass
        elif a.cmd == "push":
            image = image_data_url(Path(a.image).read_bytes()) if a.image else ""
            n = make_notice(a.title, a.text, a.link, a.kind, image, a.version, a.id)
            add(a.dir, n)
            print(f"[pusher] pushed {n['id']}")
        elif a.cmd == "repush":
            print(f"[pusher] pushed again as {repush(a.dir, a.id)['id']}")
        elif a.cmd == "list":
            for n in load(a.dir)["notices"]:
                print(f"{n['id']}\t{n['kind']}\t{n.get('title', '')}\t{n['link']}")
        elif a.cmd == "remove":
            with LOCK:
                cat = load(a.dir)
                cat["notices"] = [x for x in cat["notices"] if x["id"] != a.id]
                save(a.dir, cat)
        elif a.cmd == "clear":
            save(a.dir, {"notices": []})
    except ValueError as e:
        sys.exit(f"[pusher] {e}")


if __name__ == "__main__":
    main()
