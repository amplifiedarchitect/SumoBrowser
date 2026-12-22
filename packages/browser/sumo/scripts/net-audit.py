#!/usr/bin/env python3
# Copyright 2026 Amplified Architect
# SPDX-License-Identifier: AGPL-3.0-or-later
"""net-audit.py — which hosts does a fresh Sumo profile contact? FAIL on any Google or analytics host.

Launches the test build's runnable copy ($SUMO_RUN_DIR/<out dir>) headless and
muted with a brand-new profile and a net-log, loads a few pages that themselves embed
nothing from Google (example.com, Wikipedia in English and German, Brave Search, a
local page with a sign-in form, a local DRM page, the new tab page, Settings), waits,
closes the browser over CDP so the net-log is complete, and lists every host it
resolved, connected to or requested, with the Chromium traffic annotation (which
browser feature sent it) for each request.

Defaults = what a new user gets: first run included (pass --no-first-run for the
agents' launch), no prefs seeded. --local-state seeds Local State JSON (e.g. to turn
the Google component updates switch on and watch the updater run).

  python3 scripts/net-audit.py                       # 180 s, exit 1 on any Google host
  python3 scripts/net-audit.py --seconds 330 --json logs/net-audit-after.json
  python3 scripts/net-audit.py --local-state '{"sumo":{"component_updates_enabled":true}}' --expect-google

Exit: 0 = no Google host (or, with --expect-google, at least one), 1 = the opposite,
2 = the harness failed. Also prints the browser's effective Google-related prefs.
"""
import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sumo_cdp as cdp  # noqa: E402

CHROMIUM_SRC = os.environ.get("CHROMIUM_SRC", "/mnt/wsl/sumo-build/chromium-src/src")
ANNOTATIONS = CHROMIUM_SRC + "/tools/traffic_annotation/summary/annotations.xml"

# Google-run hosts: any name containing "google" (google.<cc>, googleapis, gstatic
# relays such as google-ohttp-relay-*.fastly-edge.com, dns.google) plus Google's
# other domains.
GOOGLE_DOMAINS = (
    "gstatic.com", "gvt1.com", "gvt2.com", "gvt3.com", "ggpht.com", "ytimg.com",
    "youtube.com", "youtube-nocookie.com", "googlevideo.com", "doubleclick.net",
    "googlesyndication.com", "googleadservices.com", "google-analytics.com",
    "googletagmanager.com", "googletagservices.com", "app-measurement.com", "1e100.net",
    "withgoogle.com", "chrome.com", "chromium.org", "appspot.com", "goo.gl", "g.co",
    "gmail.com", "android.com", "firebaseio.com", "crashlytics.com", "recaptcha.net",
)


# Analytics services (release gate "No analytics code"): Sumo sends none.
ANALYTICS_DOMAINS = ("posthog.com",)


def is_analytics(host):
    host = host.lower().rstrip(".")
    return any(host == d or host.endswith("." + d) for d in ANALYTICS_DOMAINS)


def is_google(host):
    host = host.lower().rstrip(".")
    return "google" in host or any(host == d or host.endswith("." + d) for d in GOOGLE_DOMAINS)


def annotation_names():
    """traffic_annotation hash -> unique id (net/traffic_annotation hash function)."""
    try:
        ids = re.findall(r'<item id="([^"]+)"', open(ANNOTATIONS).read())
    except OSError:
        return {}
    out = {}
    for i in ids:
        h = 0
        for ch in i.encode():
            h = (h * 31 + ch) % 138003713
        out[h] = i
    return out


def load_netlog(path):
    """A net-log is one JSON object; a browser that died early leaves it unclosed."""
    s = open(path, encoding="utf-8", errors="replace").read().rstrip()
    try:
        return json.loads(s)
    except json.JSONDecodeError:
        s = s.rstrip(",")
        for tail in ("]}", "}]}", "\n]}"):
            try:
                return json.loads(s + tail)
            except json.JSONDecodeError:
                continue
        # cut at the last complete event line
        cut = s.rfind("},\n")
        return json.loads(s[:cut + 1] + "]}")


URL_KEYS = ("url",)
HOST_EVENTS = {
    "HOST_RESOLVER_MANAGER_REQUEST": "host", "HOST_RESOLVER_MANAGER_JOB": "host",
    "DNS_TRANSACTION": "hostname", "QUIC_SESSION": "host", "HTTP2_SESSION": "host",
    "CERT_VERIFIER_JOB": "host", "QUIC_SESSION_POOL_JOB": "host",
}
URL_EVENTS = ("REQUEST_ALIVE", "URL_REQUEST_START_JOB", "HTTP_STREAM_JOB_CONTROLLER",
              "CORS_REQUEST", "WEB_SOCKET_CONNECT_JOB")
GROUP_EVENTS = ("TCP_CLIENT_SOCKET_POOL_REQUESTED_SOCKET", "SOCKET_POOL_CONNECT_JOB_CREATED")


def host_of(value):
    v = value.strip()
    v = re.sub(r"^[a-z][a-z0-9+.-]*://", "", v)   # scheme (also "https://host:443 <...>")
    v = v.split("/")[0].split(" ")[0].split("?")[0]
    if v.startswith("["):
        return v[1:v.find("]")]
    return v.rsplit(":", 1)[0] if v.count(":") == 1 else v


def hosts_from_netlog(path):
    d = load_netlog(path)
    ev_names = {v: k for k, v in d["constants"]["logEventTypes"].items()}
    names = annotation_names()
    hosts = {}

    def add(h, kind, url=None, annotation=None):
        if not h or h in ("localhost",) or re.fullmatch(r"[\d.]+|[0-9a-f:]+", h):
            return
        e = hosts.setdefault(h, {"kinds": set(), "urls": [], "annotations": set()})
        e["kinds"].add(kind)
        if url and len(e["urls"]) < 3 and url not in e["urls"]:
            e["urls"].append(url[:160])
        if annotation is not None:
            e["annotations"].add(names.get(annotation, str(annotation)))

    for ev in d["events"]:
        name = ev_names.get(ev["type"], "")
        p = ev.get("params") or {}
        if name in URL_EVENTS and isinstance(p.get("url"), str):
            u = p["url"]
            if u.startswith(("http:", "https:", "ws:", "wss:")):
                add(host_of(u), name, u, p.get("traffic_annotation"))
        elif name in HOST_EVENTS and isinstance(p.get(HOST_EVENTS[name]), str):
            add(host_of(p[HOST_EVENTS[name]]), name)
        elif name in GROUP_EVENTS and isinstance(p.get("group_id"), str):
            add(host_of(p["group_id"]), name)
    return hosts


FORM_PAGE = """<!doctype html><meta charset=utf-8><title>Sign in</title>
<h1>Sign in</h1><form action="/done" method="post">
<label>Email <input type=email name=email autocomplete=email></label>
<label>Password <input type=password name=password autocomplete=current-password></label>
<label>Name <input name=name autocomplete=name></label>
<label>Address <input name=address autocomplete=street-address></label>
<label>City <input name=city autocomplete=address-level2></label>
<label>ZIP <input name=zip autocomplete=postal-code></label>
<button>Sign in</button></form>"""

DRM_PAGE = """<!doctype html><meta charset=utf-8><title>DRM test</title>
<h1 id=r>checking</h1><script>
navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{initDataTypes:['cenc'],
  videoCapabilities:[{contentType:'video/mp4; codecs="avc1.42E01E"'}]}])
 .then(() => { document.getElementById('r').textContent = 'widevine: available'; })
 .catch(e => { document.getElementById('r').textContent = 'widevine: ' + e.name; });
</script>"""

# Effective values (defaults included) of the prefs that keep Google off.
PREF_CHECKS = (
    ("prefs", "safebrowsing.enabled", False),
    ("prefs", "translate.enabled", False),
    ("prefs", "alternate_error_pages.enabled", False),
    ("prefs", "extensions.block_external_extensions", True),
    ("prefs", "spellcheck.use_spelling_service", False),
    ("prefs", "url_keyed_anonymized_data_collection.enabled", False),
    ("prefs", "privacy_sandbox.m1.topics_enabled", False),
    ("local", "sumo.component_updates_enabled", False),
    ("local", "user_experience_metrics.reporting_enabled", False),
    # Google's AI features off (sumo_pref_defaults.cc, enterprise_policy_registry.cc patch).
    ("prefs", "browser.gemini_settings", 1),
    ("prefs", "omnibox.ai_mode_settings", 1),
    ("prefs", "lens.policy.lens_overlay_settings", 1),
    ("prefs", "contextual_search.search_content_sharing_settings", 1),
    ("prefs", "devtools.gen_ai_settings", 2),
    ("prefs", "policy.built_in_ai_apis_enabled", False),
    ("prefs", "optimization_guide.model_execution.compose_enterprise_policy_allowed", 2),
    ("local", "optimization_guide.gen_ai_local_foundational_model_settings", 1),
    ("local", "optimization_guide.on_device_foundational_model_user_settings", False),
)


def dig(obj, dotted):
    for part in dotted.split("."):
        if not isinstance(obj, dict) or part not in obj:
            return None
        obj = obj[part]
    return obj


AGENT_SETTINGS = f"chrome-extension://{cdp.AGENT_EXTENSION_ID}/app.html#/settings/advanced"

READ_PREFS_JS = """(async (keys) => {
  if (typeof chrome === 'undefined' || !chrome.sumo || !chrome.sumo.getPref) return null;
  const out = {};
  for (const k of keys) {
    out[k] = await new Promise(r => chrome.sumo.getPref(k, p =>
      r(chrome.runtime.lastError ? '(error: ' + chrome.runtime.lastError.message + ')' : (p ? p.value : null))));
  }
  return out;
})(%s)"""


def read_effective_prefs(pg):
    """Effective values (defaults included) through the agent's own path: Settings >
    Advanced reads prefs with chrome.sumo.getPref (Local State first, then the
    profile), the same call this check makes from that page."""
    keys = [k for _, k, _ in PREF_CHECKS]
    for _ in range(6):
        cdp.navigate(pg, AGENT_SETTINGS, settle=5)
        got = cdp.evaluate(pg, READ_PREFS_JS % json.dumps(keys))
        if got:
            return {(store, k): got.get(k) for store, k, _ in PREF_CHECKS}
    return {}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--seconds", type=int, default=180, help="total run time (default 180)")
    ap.add_argument("--out", default=cdp.out_name(), help="out dir name (default $SUMO_OUT_NAME)")
    ap.add_argument("--no-first-run", action="store_true", help="launch as the agents do")
    ap.add_argument("--local-state", help="seed Local State with this JSON")
    ap.add_argument("--expect-google", action="store_true",
                    help="pass only if a Google host IS contacted (switch-on check)")
    ap.add_argument("--json", help="write the host list here")
    ap.add_argument("--port", type=int, default=9341)
    ap.add_argument("--tag", default="net-audit")
    a = ap.parse_args()
    a.port = cdp.free_port(a.port)

    logs = cdp.LOGS
    profile = f"{logs}/profiles/{a.tag}"
    netlog = f"{logs}/{a.tag}.netlog.json"
    chrome_log = f"{logs}/{a.tag}.chrome.log"
    for f in (netlog, chrome_log):
        if os.path.exists(f):
            os.remove(f)
    cdp.kill_test_chrome(a.out)
    cdp.fresh_profile(profile, local_state=json.loads(a.local_state) if a.local_state else None)

    www = tempfile.mkdtemp(prefix="sumo-net-audit-")
    open(www + "/form.html", "w").write(FORM_PAGE)
    open(www + "/drm.html", "w").write(DRM_PAGE)
    srv, port = cdp.serve(www)
    local = f"http://127.0.0.1:{port}"
    pages = [
        "https://example.com/",
        local + "/form.html",
        "https://en.wikipedia.org/wiki/Sumo",
        "https://de.wikipedia.org/wiki/Sumo",
        "https://search.brave.com/search?q=sumo+wrestling",
        local + "/drm.html",
        "chrome://newtab/",
        "chrome://settings/",
    ]

    start = time.time()
    proc = cdp.launch(profile, a.port, first_run=not a.no_first_run, log_file=chrome_log, out=a.out,
                      extra=[f"--log-net-log={cdp.win_path(netlog)}", "--net-log-capture-mode=Default"])
    effective = {}
    try:
        cdp.wait_cdp(a.port)
        pg = cdp.page(a.port)
        for u in pages:
            cdp.navigate(pg, u, settle=10)
            if u.endswith("/drm.html"):
                print(f"[net-audit] drm page: {cdp.evaluate(pg, 'document.getElementById(\"r\").textContent')}")
        # Let timers fire (component updater, Safe Browsing, GCM, network time...).
        remaining = a.seconds - (time.time() - start) - 15
        if remaining > 0:
            time.sleep(remaining)
        effective = read_effective_prefs(pg)
        pg.close()
    except Exception as e:
        print(f"[net-audit] harness error: {e}")
        cdp.close_browser(a.port, proc, a.out)
        srv.shutdown()
        return 2
    cdp.close_browser(a.port, proc, a.out)
    srv.shutdown()
    shutil.rmtree(www, ignore_errors=True)

    if not os.path.exists(netlog):
        print(f"[net-audit] harness error: no net-log at {netlog}")
        return 2
    hosts = hosts_from_netlog(netlog)
    google = sorted(h for h in hosts if is_google(h))
    analytics = sorted(h for h in hosts if is_analytics(h))
    print(f"[net-audit] {len(hosts)} host(s) in {int(time.time() - start)} s "
          f"({'first run' if not a.no_first_run else '--no-first-run'}"
          f"{', Local State seeded' if a.local_state else ''}):")
    for h in sorted(hosts, key=lambda h: (not is_google(h), h)):
        e = hosts[h]
        mark = "GOOGLE" if is_google(h) else "TRACK " if is_analytics(h) else "      "
        ann = ",".join(sorted(e["annotations"])) or "-"
        print(f"  {mark} {h:45s} {ann:40s} {e['urls'][0] if e['urls'] else ''}")
    if a.json:
        with open(a.json, "w") as f:
            json.dump({h: {"google": is_google(h), "analytics": is_analytics(h), "annotations": sorted(e["annotations"]),
                           "urls": e["urls"], "kinds": sorted(e["kinds"])} for h, e in hosts.items()},
                      f, indent=1, sort_keys=True)

    pref_bad = []
    for store, key, want in PREF_CHECKS:
        if a.local_state and store == "local" and key == "sumo.component_updates_enabled":
            want = True
        have = effective.get((store, key))
        ok = have == want
        if not ok:
            pref_bad.append(f"{key}={have} (want {want})")
        print(f"  pref {'ok ' if ok else 'BAD'} {key} = {have}")

    if a.expect_google:
        verdict = bool(google)
        print(f"[net-audit] {'PASS' if verdict else 'FAIL'}: Google hosts with the switch on: "
              f"{', '.join(google) or 'none'}")
        return 0 if verdict else 1
    if analytics:
        print(f"[net-audit] FAIL: analytics host(s): {', '.join(analytics)}")
    if google or pref_bad or analytics:
        print(f"[net-audit] FAIL: {len(google)} Google host(s): {', '.join(google) or 'none'}"
              f"{'; prefs: ' + '; '.join(pref_bad) if pref_bad else ''}")
        return 1
    print(f"[net-audit] PASS: no Google or analytics host among {len(hosts)} contacted; Google prefs off")
    return 0


if __name__ == "__main__":
    sys.exit(main())
