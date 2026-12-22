/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { LAUNCH_KEY_HEADER } from '@sumo/shared/constants/agent-server'

/** The browser's MCP port and the user's key for it (Settings > Sumo as MCP). */
export interface McpPortAccess {
  port: number
  key: string
}

/**
 * The keys the browser gave this server at launch, set once by main.ts. The launch key opens this server to Sumo's own
 * parts; the MCP port's key is what the coding agents Sumo launches get with
 * the MCP URL.
 */
let launchKey: string | null = null
let mcpPortKey: string | null = null
let mcpPort: McpPortAccess | null = null

export function setServerKeys(keys: {
  launchKey: string | null
  mcpPortKey?: string | null
  mcpPort: McpPortAccess | null
}): void {
  launchKey = keys.launchKey
  mcpPortKey = keys.mcpPortKey ?? null
  mcpPort = keys.mcpPort
}

export function getLaunchKey(): string | null {
  return launchKey
}

/** The secret only the MCP port adds: this server serves /mcp to it alone. */
export function getMcpPortKey(): string | null {
  return mcpPortKey
}

export function getMcpPortAccess(): McpPortAccess | null {
  return mcpPort
}

/** The header the server's own calls to itself (and to SumoLink) carry. */
export function launchKeyHeaders(): Record<string, string> {
  return launchKey ? { [LAUNCH_KEY_HEADER]: launchKey } : {}
}
