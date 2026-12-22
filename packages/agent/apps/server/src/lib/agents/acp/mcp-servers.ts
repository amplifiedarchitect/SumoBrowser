/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { AcpxMcpServerConfig } from '@sumo/acpx-ai-provider'
import type { BrowserContext } from '@sumo/shared/schemas/browser-context'
import { SUMO_TOOL_LEASE_HEADER } from '../../browser-tool-lease'
import { getMcpPortAccess, launchKeyHeaders } from '../../server-keys'

const SUMO_MCP_NAME = 'sumo'

export interface BuildAcpMcpServersInput {
  serverPort: number
  browserToolLeaseToken: string
  readOnly: boolean
  browserContext?: BrowserContext
}

export function buildAcpMcpServers(
  input: BuildAcpMcpServersInput,
): AcpxMcpServerConfig[] {
  const browserContext = input.browserContext
  const readOnlyQuery = input.readOnly ? '?read_only=1' : ''
  // The coding agents Sumo launches reach Sumo's tools like any MCP client:
  // the browser's MCP port with the user's key. A development server with no browser behind it has neither, and
  // gives its own port.
  const mcpPort = getMcpPortAccess()
  const url = mcpPort
    ? `http://127.0.0.1:${mcpPort.port}/mcp${readOnlyQuery}`
    : `http://127.0.0.1:${input.serverPort}/mcp${readOnlyQuery}`
  const headers: Record<string, string> = {
    [SUMO_TOOL_LEASE_HEADER]: input.browserToolLeaseToken,
    ...(mcpPort
      ? { Authorization: `Bearer ${mcpPort.key}` }
      : launchKeyHeaders()),
  }

  const servers: AcpxMcpServerConfig[] = [
    {
      type: 'http',
      name: SUMO_MCP_NAME,
      url,
      headers,
    },
  ]

  for (const server of browserContext?.customMcpServers ?? []) {
    if (server.name.trim().toLowerCase() === SUMO_MCP_NAME) continue
    servers.push({
      type: 'http',
      name: server.name,
      url: server.url,
      headers: {},
    })
  }

  return servers
}
