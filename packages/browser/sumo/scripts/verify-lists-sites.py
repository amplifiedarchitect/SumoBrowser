#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""verify-lists-sites.py: do ordinary sites still work with a new set of Shields lists? (headless)

  SUMO_OUT_NAME=<run copy> python3 verify-lists-sites.py --old DIR --new DIR [--assets DIR]

One tab reads each site twice, one site after another: with the old lists, then with the new ones (the three files,
written into --assets, where the browser reads its bundled lists: the run copy's folder, or its version folder in an
installed layout). A site has to show its own marker (a selector only the working page has) and at least half its
text from before. A site that does not work with the old lists either (a robot check, no network) says nothing and is
left out; fewer than MIN_SITES left fails the run. YouTube also has to play: the video's clock runs and no ad shows.
Leaves the new lists in --assets. Prints PASS/FAIL lines; exits 1 on any FAIL.
"""
import argparse
import json
import os
import shutil
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp  # noqa: E402

LISTS = ("sumo_filters.txt", "sumo_scriptlets.txt", "sumo_resources.json")
PROFILE = sumo_cdp.SUMO + "/build/test-profiles/lists-sites"
LOG = sumo_cdp.LOGS + "/verify-lists-sites.log"
VIDEO = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"      # Big Buck Bunny, as in verify-youtube-shields.py
SITES = {
    "https://en.wikipedia.org/wiki/Sumo": "#firstHeading",
    "https://github.com/torvalds/linux": "[itemprop=name], #repository-container-header",
    "https://www.google.com/": "textarea[name=q], input[name=q]",
    "https://duckduckgo.com/?q=weather": "article, [data-testid=result]",
    "https://www.bing.com/search?q=weather": "#b_results",
    "https://www.bbc.com/news": "main a[href*='/news/']",
    "https://www.cnn.com/": ".container__headline, .container_lead-plus-headlines",
    "https://www.nytimes.com/": "main a[href*='/20']",
    "https://www.theguardian.com/us": "main a[href*='/20']",
    "https://news.ycombinator.com/": ".athing",
    "https://stackoverflow.com/questions": ".s-post-summary",
    "https://www.ebay.com/": "#gh-ac, input[name=_nkw]",
    "https://www.amazon.com/": "#twotabsearchtextbox, #nav-logo",
    "https://www.imdb.com/title/tt0111161/": "[data-testid=hero__pageTitle], h1",
    "https://weather.com/": "main, #appWrapper",
    "https://www.espn.com/": ".headlineStack, .contentItem",
    "https://www.paypal.com/signin": "#email",
    "https://login.microsoftonline.com/": "input[type=email]",
    "https://store.steampowered.com/": "#global_header, .home_page_content",
    "https://www.reddit.com/r/linux/": "shreddit-post, .thing",
}
MIN_SITES = 10
SETTLE = 9                  # seconds from navigation to measuring
MEASURE = """(marker => { const t = (document.body ? document.body.innerText : '').trim();
  const m = [...document.querySelectorAll(marker)].some(e => { const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; });
  return {marker: m, text: t.length, title: document.title}; })"""
PLAY = """(async () => { const v = document.querySelector('#movie_player video'); if (!v) return null;
  v.muted = true; let ads = 0; const t0 = v.currentTime; let err = '';
  try { await v.play(); } catch (e) { err = String(e); }
  for (let i = 0; i < 24; i++) { await new Promise(r => setTimeout(r, 500));
    if (document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting')) ads++; }
  return {played: v.currentTime - t0, ads, duration: v.duration, err}; })()"""

failures = []


def check(name, ok, detail=""):
    print(f"{'PASS' if ok else 'FAIL'} {name}{': ' + detail if detail else ''}", flush=True)
    if not ok:
        failures.append(name)


def use(lists, assets):
    for name in LISTS:
        shutil.copyfile(f"{lists}/{name}", f"{assets}/{name}.tmp")
        os.replace(f"{assets}/{name}.tmp", f"{assets}/{name}")


def measure(pg, url):
    try:
        sumo_cdp.navigate(pg, url, settle=SETTLE)
        return sumo_cdp.evaluate(pg, f"{MEASURE}({json.dumps(SITES[url])})") or {}
    except Exception as e:                                  # a page that never answers is a page that does not work
        return {"error": type(e).__name__}


def play(pg):
    try:
        sumo_cdp.navigate(pg, VIDEO, settle=SETTLE)
        r = pg.call("Runtime.evaluate", {"expression": PLAY, "returnByValue": True, "awaitPromise": True,
                                         "userGesture": True}, timeout=40)
        return r.get("result", {}).get("value") or {}
    except Exception as e:
        return {"error": type(e).__name__}


def works(m):
    return bool(m.get("marker")) and m.get("text", 0) >= 20


def same(old, new):
    return works(new) and new["text"] >= 0.5 * old["text"]


def loaded(lists):
    """The browser's own log says it read these two lists and this library (by size)."""
    with open(LOG, encoding="utf-8", errors="replace") as f:
        said = f.read()
    return all(f"({os.path.getsize(f'{lists}/{name}')} bytes)" in said for name in LISTS)


def visit(old=None):
    """Every site, then the video, in one tab of a fresh profile. A page that fails is read once more: slow is not
    broken. `old`: what the old lists gave, to know which pages failed."""
    sumo_cdp.kill_test_chrome()
    sumo_cdp.fresh_profile(PROFILE)
    if os.path.exists(LOG):
        os.remove(LOG)
    port = sumo_cdp.free_port(9560)
    proc = sumo_cdp.launch(PROFILE, port, first_run=False, log_file=LOG)
    try:
        pg = sumo_cdp.page(port, timeout=90) if sumo_cdp.wait_cdp(port) else None
        time.sleep(8)                                       # the engine reads the lists; the first page needs it
        found = {}
        for url in SITES:
            m = measure(pg, url)
            if not works(m) if old is None else works(old[url]) and not same(old[url], m):
                m = measure(pg, url)
            found[url] = m
        video = play(pg)
        pg.close()
        return found, video
    finally:
        sumo_cdp.close_browser(port, proc)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--old", required=True)
    ap.add_argument("--new", required=True)
    ap.add_argument("--assets", default=f"{sumo_cdp.RUN_DIR}/{sumo_cdp.out_name()}")
    a = ap.parse_args()
    use(a.old, a.assets)
    old, old_play = visit()
    check("the browser ran with the old lists", loaded(a.old), a.old)
    use(a.new, a.assets)
    new, new_play = visit(old)
    check("the browser ran with the new lists", loaded(a.new), a.new)

    judged = [u for u in SITES if works(old[u])]
    for u in SITES:
        if u in judged:
            check(u, same(old[u], new[u]),
                  f"text {old[u]['text']} -> {new[u].get('text')}, marker {new[u].get('marker', new[u].get('error'))}")
        else:
            print(f"SKIP {u}: not usable with the old lists either ({json.dumps(old[u])})", flush=True)
    check(f"at least {MIN_SITES} sites could be judged", len(judged) >= MIN_SITES, f"{len(judged)} of {len(SITES)}")
    print(f"INFO YouTube with the old lists: {json.dumps(old_play)}", flush=True)
    if max(old_play.get("played", 0), new_play.get("played", 0)) > 5:
        check("YouTube plays with no ad", new_play.get("played", 0) > 5 and new_play.get("ads") == 0,
              json.dumps(new_play))
    else:
        print(f"SKIP YouTube playback: it plays with neither set here ({json.dumps(new_play)})", flush=True)
    print(f"{'FAIL' if failures else 'PASS'} verify-lists-sites: {len(failures)} failure(s)", flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
