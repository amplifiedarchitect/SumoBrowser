#!/usr/bin/env python3
"""make-icons.py: render Sumo's whole browser icon set from the wrestler master image.

Rewrites every image in packages/browser/resources/sumo/icons/, resources/sumo/logo.png and
the dark-mode WebUI toolbar logo (chromium_files/products/sumo/.../chrome_logo_dark.svg) (what sumo/prep.py copies
into chrome/app/theme/: the exe and taskbar icon, Start tiles, About page logo, infobar and
toolbar product logos, document icons) at its existing size and format, from
sumo/rename/assets/sumo-logo-1024.png. Deterministic: rerunning gives the same bytes.

  PNG        resized (Lanczos); *_mono / *_white variants are white silhouettes
  ICO        the same size list the file had
  ICNS       macOS app/document icons
  XPM        Linux 32px icon (palette, transparent background)
  SVG        the 256 px PNG embedded (product_logo.svg, product_logo_animation.svg)
  Assets.car the icon a Mac shows, compiled from Assets.xcassets on a Mac, not here:
             xcrun actool Assets.xcassets --compile <out> --platform macosx --minimum-deployment-target 12.0 \
               --app-icon AppIcon --output-partial-info-plist <out>/info.plist

Usage: python3 make-icons.py [--check]   (--check: exit 1 if any file would change)
"""
import base64
import io
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
MASTER = HERE / "assets/sumo-logo-1024.png"
ICONS = HERE.parents[1] / "resources/sumo/icons"
LOGO = HERE.parents[1] / "resources/sumo/logo.png"      # the product's large logo
# Chromium's WebUI toolbar logo in dark mode (Settings, History, Downloads, Extensions...):
# upstream ships the Chromium mark there; Sumo's replacement (chromium_files, prep step 2).
DARK_LOGO = HERE.parents[1] / "chromium_files/products/sumo/ui/webui/resources/images/chrome_logo_dark.svg"
ICO_SIZES = {  # Windows icons: sizes each file carries
    "win/app_list.ico": [16, 20, 24, 32, 40, 48, 64, 128, 256],
    "win/chromium.ico": [16, 20, 24, 32, 40, 48, 64, 128, 256],
    "win/incognito.ico": [16, 20, 24, 32, 40, 48, 64, 128, 256],
    "win/chromium_doc.ico": [16, 32, 48, 256],
    "win/chromium_pdf.ico": [16, 32, 48, 256],
}


def master():
    im = Image.open(MASTER).convert("RGBA")
    assert im.size == (1024, 1024), im.size
    return im


def sized(im, w, h=None):
    return im.resize((w, h or w), Image.LANCZOS)


def silhouette(im):
    white = Image.new("RGBA", im.size, (255, 255, 255, 0))
    white.putalpha(im.getchannel("A"))
    return white


def png_bytes(im):
    b = io.BytesIO()
    im.save(b, "PNG", optimize=True)
    return b.getvalue()


def xpm(im, name):
    small = sized(im, 32)
    alpha = small.getchannel("A")
    pal = small.convert("RGB").quantize(colors=60, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    colors = pal.getpalette()[: 3 * 60]
    chars = [chr(c) for c in range(ord("a"), ord("z") + 1)] + [chr(c) for c in range(ord("A"), ord("Z") + 1)] \
        + list("0123456789")
    keys = ["  "] + [chars[i // len(chars)] + chars[i % len(chars)] if i >= len(chars) else chars[i] + " "
                     for i in range(60)]
    lines = ['/* XPM */', f'static char *{name}[] = {{', '/* columns rows colors chars-per-pixel */',
             f'"32 32 61 2 ",', f'"{keys[0]} c None",']
    for i in range(60):
        r, g, b = colors[3 * i: 3 * i + 3]
        lines.append(f'"{keys[i + 1]} c #{r:02X}{g:02X}{b:02X}",')
    lines.append("/* pixels */")
    px, al = pal.load(), alpha.load()
    rows = []
    for y in range(32):
        rows.append('"' + "".join(keys[0] if al[x, y] < 128 else keys[px[x, y] + 1] for x in range(32)) + '"')
    lines.append(",\n".join(rows))
    lines.append("};")
    return ("\n".join(lines) + "\n").encode()


def svg(im):
    data = base64.b64encode(png_bytes(sized(im, 256))).decode()
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">'
            f'<image width="256" height="256" href="data:image/png;base64,{data}"/></svg>\n').encode()


def toolbar_svg(im):
    data = base64.b64encode(png_bytes(sized(im, 64))).decode()
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">'
            f'<image width="24" height="24" href="data:image/png;base64,{data}"/></svg>\n').encode()


def render(rel, path, im):
    if path == DARK_LOGO:
        return toolbar_svg(im)
    suffix = path.suffix.lower()
    if suffix == ".png":
        w, h = Image.open(path).size
        side = min(w, h)                             # square logo, centered on its canvas
        out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        out.alpha_composite(sized(im, side), ((w - side) // 2, (h - side) // 2))
        if "_mono" in rel or "_white" in rel:
            out = silhouette(out)
        return png_bytes(out)
    if suffix == ".ico":
        sizes = ICO_SIZES[rel]
        b = io.BytesIO()
        sized(im, 256).save(b, "ICO", sizes=[(s, s) for s in sizes])
        return b.getvalue()
    if suffix == ".icns":
        b = io.BytesIO()
        im.save(b, "ICNS")
        return b.getvalue()
    if suffix == ".xpm":
        return xpm(im, path.stem)
    if suffix == ".svg":
        return svg(im)
    return None                                      # Assets.car, Contents.json: untouched


def main():
    check = "--check" in sys.argv
    im = master()
    changed = []
    DARK_LOGO.parent.mkdir(parents=True, exist_ok=True)
    for path in sorted(p for p in ICONS.rglob("*") if p.is_file()) + [LOGO, DARK_LOGO]:
        rel = str(path.relative_to(ICONS)) if path.is_relative_to(ICONS) else path.name
        data = render(rel, path, im)
        if path == DARK_LOGO and not path.exists():
            path.write_bytes(b"")
        if data is None or path.read_bytes() == data:
            continue
        changed.append(rel)
        if not check:
            path.write_bytes(data)
    print(f"[make-icons] {'would change' if check else 'wrote'} {len(changed)} file(s) in {ICONS}")
    for rel in changed:
        print(f"  {rel}")
    sys.exit(1 if check and changed else 0)


if __name__ == "__main__":
    main()
