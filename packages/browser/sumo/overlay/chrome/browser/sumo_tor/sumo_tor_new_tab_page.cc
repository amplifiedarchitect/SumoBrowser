// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

#include "chrome/browser/sumo_tor/sumo_tor_new_tab_page.h"

#include <string>

#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "chrome/browser/browser_process.h"
#include "chrome/browser/sumo_tor/sumo_tor_bridges.h"
#include "content/public/browser/web_ui.h"

namespace sumo_tor {

namespace {

// Colors: the Tor window's frame (sumo_tor_theme.cc), Sumo blue's light step
// for dark grounds (#5A9AFE), the agent app's radius (0.65rem) and font stack.
constexpr char kHtml[] = R"HTML(<!doctype html>
<html dir="ltr" lang="en">
<head>
<meta charset="utf-8">
<meta name="color-scheme" content="dark">
<title>New Tor tab</title>
<style>
:root {
  --ground: #162C57; --card: #1F3B73; --line: #2E4E8C;
  --text: #F5F7FA; --muted: #B0B8C4; --blue: #5A9AFE;
  --green: #4ADE80; --red: #F87171; --radius: 0.65rem;
}
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; background: var(--ground);
  color: var(--text); font: 15px/1.5 system-ui, -apple-system, "Segoe UI",
  Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
main { max-width: 760px; margin: 0 auto; padding: 56px 24px 40px; }
header { display: flex; align-items: center; gap: 14px; }
header svg { flex: none; }
h1 { margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -0.01em; }
.lede { margin: 10px 0 24px; color: var(--muted); }
.status { display: flex; align-items: center; gap: 12px; padding: 14px 16px;
  background: var(--card); border: 1px solid var(--line);
  border-radius: var(--radius); }
.dot { flex: none; width: 10px; height: 10px; border-radius: 50%;
  background: var(--muted); }
.ready .dot { background: var(--green); }
.connecting .dot { background: var(--blue); animation: pulse 1.2s infinite; }
.failed .dot { background: var(--red); }
@keyframes pulse { 50% { opacity: 0.35; } }
.status-text { flex: 1; min-width: 0; }
#state { font-weight: 600; }
#detail { color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.bar { height: 4px; margin-top: 8px; border-radius: 2px;
  background: var(--line); overflow: hidden; }
.bar > div { height: 100%; width: 0; background: var(--blue);
  transition: width 0.3s; }
button { font: inherit; font-size: 13px; font-weight: 600; color: var(--ground);
  background: var(--blue); border: 0; border-radius: calc(var(--radius) - 2px);
  padding: 6px 14px; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px;
  margin-top: 16px; }
@media (max-width: 640px) { .cols { grid-template-columns: 1fr; } }
section { padding: 16px 18px; background: var(--card);
  border: 1px solid var(--line); border-radius: var(--radius); }
h2 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
ul { margin: 0; padding-left: 18px; color: var(--muted); }
li { margin: 6px 0; }
li b { color: var(--text); font-weight: 600; }
.tips { margin-top: 16px; color: var(--muted); font-size: 13px; }
.tips p { margin: 6px 0; }
.tips b { color: var(--text); font-weight: 600; }
[hidden] { display: none !important; }
</style>
</head>
<body>
<main>
  <header>
    <svg width="40" height="40" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill="none" stroke="#5A9AFE"
        stroke-width="1.6"/>
      <circle cx="12" cy="12" r="6.5" fill="none" stroke="#5A9AFE"
        stroke-width="1.4"/>
      <circle cx="12" cy="12" r="3" fill="#5A9AFE"/>
    </svg>
    <h1>This is a Tor window</h1>
  </header>
  <p class="lede">Pages here go through the Tor network. Sites see a Tor
    relay's address, not yours, and .onion sites open here. Nothing from this
    window is kept after it closes.</p>

  <div class="status" id="status" role="status" aria-live="polite">
    <div class="dot"></div>
    <div class="status-text">
      <div id="state">Checking Tor&hellip;</div>
      <div id="detail"></div>
      <div class="bar" id="bar" hidden><div id="fill"></div></div>
    </div>
    <button id="retry" hidden>Try again</button>
  </div>

  <div class="cols">
    <section>
      <h2>Tor protects</h2>
      <ul>
        <li><b>Your address.</b> Sites see a Tor relay's, not yours.</li>
        <li><b>Where you go.</b> Your internet provider sees that you use Tor,
          not which sites you visit.</li>
        <li><b>One site from another.</b> Each site gets its own Tor circuits, so one
          site can't link you to another by your connection.</li>
        <li><b>.onion sites,</b> reached inside Tor from end to end.</li>
        <li><b>This window's traces.</b> History, cookies and site data are
          gone when it closes.</li>
      </ul>
    </section>
    <section>
      <h2>Tor does not protect</h2>
      <ul>
        <li><b>What you tell a site.</b> Sign in, and the site knows it's
          you.</li>
        <li><b>Pages without HTTPS</b> from the last Tor relay, which can read
          and change them. Sumo upgrades to HTTPS here and asks before a page
          loads without it.</li>
        <li><b>Files you open outside Sumo.</b> A downloaded document can
          connect without Tor.</li>
        <li><b>Your device.</b> Anything that can see your screen or
          keyboard.</li>
      </ul>
    </section>
  </div>

  <div class="tips">
    <p><b>A site won't load, or is slow?</b> Sumo menu &rarr;
      <b>New Tor connection for this site</b>: the tab reloads through a new
      circuit and exit relay.</p>
    <p id="bridges"></p>
  </div>
</main>
<script>
(() => {
  const $ = (id) => document.getElementById(id);
  const BRIDGES = {
    off: 'Bridges: off.',
    obfs4: 'Bridges: built-in obfs4.',
    snowflake: 'Bridges: Snowflake.',
    custom: 'Bridges: custom.',
  };
  window.sumoTorStatus = (s) => {
    const status = $('status');
    status.className = 'status';
    $('retry').hidden = true;
    $('bar').hidden = true;
    $('detail').textContent = '';
    if (s.state === 'ready') {
      status.classList.add('ready');
      $('state').textContent = 'Connected to Tor';
    } else if (s.state === 'starting' || s.state === 'bootstrapping') {
      status.classList.add('connecting');
      $('state').textContent = 'Connecting to Tor… ' + s.progress + '%';
      $('detail').textContent = s.step || '';
      $('bar').hidden = false;
      $('fill').style.width = s.progress + '%';
    } else if (s.state === 'failed') {
      status.classList.add('failed');
      $('state').textContent = 'Could not connect to Tor';
      $('detail').textContent = s.error || '';
      $('retry').hidden = false;
    } else {
      $('state').textContent = 'Tor is off';
      $('retry').hidden = false;
    }
    $('bridges').textContent = (BRIDGES[s.bridges] || BRIDGES.off) +
        ' Bridges help where Tor is blocked: Sumo Settings, Tor.';
  };
  $('retry').addEventListener('click', () => chrome.send('sumoTorRetry'));
  chrome.send('sumoTorStatus');
})();
</script>
</body>
</html>
)HTML";

}  // namespace

std::string TorNewTabHtml() {
  return kHtml;
}

SumoTorNewTabHandler::SumoTorNewTabHandler() = default;
SumoTorNewTabHandler::~SumoTorNewTabHandler() = default;

void SumoTorNewTabHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "sumoTorStatus", base::BindRepeating(&SumoTorNewTabHandler::HandleStatus,
                                           base::Unretained(this)));
  web_ui()->RegisterMessageCallback(
      "sumoTorRetry", base::BindRepeating(&SumoTorNewTabHandler::HandleRetry,
                                          base::Unretained(this)));
}

void SumoTorNewTabHandler::OnJavascriptAllowed() {
  if (!tor_observation_.IsObserving()) {
    tor_observation_.Observe(SumoTorLauncher::Get());
  }
}

void SumoTorNewTabHandler::OnJavascriptDisallowed() {
  tor_observation_.Reset();
}

void SumoTorNewTabHandler::OnTorStateChanged() {
  SendStatus();
}

void SumoTorNewTabHandler::HandleStatus(const base::ListValue& args) {
  AllowJavascript();
  SendStatus();
}

void SumoTorNewTabHandler::HandleRetry(const base::ListValue& args) {
  AllowJavascript();
  SumoTorLauncher* tor = SumoTorLauncher::Get();
  if (tor->state() == SumoTorLauncher::State::kFailed ||
      tor->state() == SumoTorLauncher::State::kOff) {
    tor->Start(base::DoNothing());
  }
  SendStatus();
}

void SumoTorNewTabHandler::SendStatus() {
  if (!IsJavascriptAllowed()) {
    return;
  }
  SumoTorLauncher* tor = SumoTorLauncher::Get();
  base::DictValue status;
  status.Set("state", SumoTorLauncher::StateName(tor->state()));
  status.Set("progress", tor->progress());
  status.Set("step", tor->progress_summary());
  status.Set("error", tor->error());
  status.Set("bridges",
             ReadBridgeConfig(g_browser_process->local_state()).mode);
  CallJavascriptFunction("sumoTorStatus", status);
}

}  // namespace sumo_tor
