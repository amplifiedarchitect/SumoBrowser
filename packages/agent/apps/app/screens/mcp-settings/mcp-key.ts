/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { readMcpKey } from '@/lib/sumo/mcp-key'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

export { mcpAuthorization, readMcpKey } from '@/lib/sumo/mcp-key'

/** The key as the page shows it until it is copied: its start and end. */
export function maskMcpKey(key: string): string {
  return key.length > 12 ? `${key.slice(0, 7)}…${key.slice(-4)}` : '…'
}

interface NewKeyDeps {
  clear: () => Promise<unknown>
  read: () => Promise<string | null>
  sleep: (ms: number) => Promise<void>
}

const defaultDeps: NewKeyDeps = {
  clear: () => getSumoAdapter().setPref(SUMO_PREFS.MCP_KEY, ''),
  read: readMcpKey,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

/**
 * Makes a new key: clearing the pref asks the browser for one (it alone makes
 * keys). The browser closes every connection the old key opened and restarts
 * the agent server, which writes the new key into the agents Sumo was
 * installed into. Resolves with the new key.
 */
export async function makeNewMcpKey(
  previous: string | null,
  deps: NewKeyDeps = defaultDeps,
): Promise<string> {
  await deps.clear()
  for (let i = 0; i < 50; i++) {
    const key = await deps.read()
    if (key && key !== previous) return key
    await deps.sleep(100)
  }
  throw new Error('The browser could not create a new key')
}
