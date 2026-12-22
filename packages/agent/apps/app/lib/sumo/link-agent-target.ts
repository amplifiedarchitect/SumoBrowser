/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { getSumoAdapter } from './adapter'
import { getAgentServerUrl } from './helpers'
import { getLinkControl, type LinkStatus, linkControl } from './link'
import { SUMO_PREFS } from './prefs'

/** The alarm that keeps SumoLink pointed at this browser's agent server. */
export const LINK_AGENT_ALARM = 'sumo-link-agent-target'

interface Deps {
  running: () => Promise<unknown>
  serverUrl: () => Promise<string>
  launchKey: () => Promise<string | null>
  control: typeof linkControl
  giveKey: (serverUrl: string, key: string) => Promise<void>
}

/** Gives the agent server the link's key (routes/sumo-link.ts on the server). */
async function giveServerKey(serverUrl: string, key: string): Promise<void> {
  const res = await fetch(`${serverUrl}/sumo-link/key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  })
  if (!res.ok)
    throw new Error(`the agent server rejected the key: ${res.status}`)
}

/** The agent server's launch key. */
async function readLaunchKey(): Promise<string | null> {
  const pref = await getSumoAdapter().getPref(SUMO_PREFS.LAUNCH_KEY)
  return typeof pref?.value === 'string' && pref.value ? pref.value : null
}

const defaultDeps: Deps = {
  running: getLinkControl,
  serverUrl: getAgentServerUrl,
  launchKey: readLaunchKey,
  control: linkControl,
  giveKey: giveServerKey,
}

/**
 * SumoLink passes the phone's assistant chats to this browser's agent server
 * (the phone's assistant is Sumo's agent, not a chat bot), so the
 * link must know where that server answers. Run as the background starts and
 * on an alarm: the link can start after the extension, and the server's port
 * can change between launches. Nothing is sent while the link is not running,
 * or while it knows the address and the server there proved itself.
 */
export async function syncLinkAgentTarget(
  deps: Deps = defaultDeps,
): Promise<void> {
  if (!(await deps.running())) return
  const url = await deps.serverUrl()
  const status = await deps.control<LinkStatus>('status')
  if (status.agent_target === url && status.agent_proven) return
  // The link forwards a phone's chat only to a server that proves it holds
  // the link's key (with Sumo closed, any program could hold the agent
  // port). The key comes from the link's
  // control API, which only this browser can call, and goes to this
  // browser's own server, again whenever the server restarted.
  const { agent_key: key } = await deps.control<{ agent_key?: string }>(
    'agent-target',
    // The agent server takes no request without its launch key: the link
    // keeps it in memory and sends it on each phone request it passes on.
    { method: 'POST', body: { url, key: (await deps.launchKey()) ?? '' } },
  )
  if (key) await deps.giveKey(url, key)
}
