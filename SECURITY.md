# Security policy

## Reporting a vulnerability

Please report security problems privately, not in a public issue: use **Report a vulnerability** on this
repository's **Security** tab (GitHub private vulnerability reporting). Include the Sumo version (the About page
in Settings), what an attacker can do, and the steps to reproduce it.

We will confirm the report, then tell you what we will do and when.

## Scope

In scope: Sumo's own code in this repository, among them the agent (extension, local agent server, MCP
endpoint), Shields, Tor windows, the privacy defaults, the update and install pipeline, and Sumo's patches to
Chromium.

A bug in Chromium itself that Sumo has not changed belongs to the
[Chromium security team](https://www.chromium.org/Home/chromium-security/reporting-security-bugs/); a bug in Tor
to the [Tor Project](https://support.torproject.org/misc/bug-or-feedback/); a bug in adblock-rust to
[Brave](https://hackerone.com/brave). Tell us as well when it affects Sumo, so we can ship the fix.

## Supported versions

Only the newest Sumo release gets security fixes. Sumo updates itself; the fix reaches you with the next update.
