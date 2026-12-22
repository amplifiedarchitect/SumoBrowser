/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'

/**
 * The MCP port's key: made by the browser
 * at first run, asked of every MCP client as `Authorization: Bearer <key>`.
 */
export async function readMcpKey(): Promise<string | null> {
  const pref = await getSumoAdapter().getPref(SUMO_PREFS.MCP_KEY)
  return typeof pref?.value === 'string' && pref.value ? pref.value : null
}

/** The header an MCP client sends, as the setup snippets show it. */
export function mcpAuthorization(key: string): string {
  return `Bearer ${key}`
}
