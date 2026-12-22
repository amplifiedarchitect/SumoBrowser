/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'bun:test'
import {
  SUMO_MCP_SERVER_NAME,
  SUMO_MCP_STDIO_SERVER_NAME,
  sumoMcpSpec,
} from '../../../src/lib/mcp-manager/manager'
import { setServerKeys } from '../../../src/lib/server-keys'

// Release-plan §1 "Ports and keys": the MCP port takes nothing without the
// user's key, so the entry Sumo writes into a coding agent carries it.
describe('the entry Sumo installs into a coding agent', () => {
  const url = 'http://127.0.0.1:9000/mcp'
  const key = `sumo_${'Z'.repeat(43)}`
  afterEach(() => setServerKeys({ launchKey: null, mcpPort: null }))

  it('carries the key for an HTTP agent', () => {
    setServerKeys({ launchKey: null, mcpPort: { port: 9000, key } })
    expect(sumoMcpSpec(SUMO_MCP_SERVER_NAME, url)).toEqual({
      transport: 'http',
      url,
      headers: { Authorization: `Bearer ${key}` },
    })
  })

  it('carries the key for a stdio agent as an mcp-remote header', () => {
    setServerKeys({ launchKey: null, mcpPort: { port: 9000, key } })
    expect(sumoMcpSpec(SUMO_MCP_STDIO_SERVER_NAME, url)).toEqual({
      transport: 'stdio',
      command: 'npx',
      args: ['mcp-remote', url, '--header', `Authorization: Bearer ${key}`],
    })
  })

  it('is the bare URL for a development server with no browser behind it', () => {
    expect(sumoMcpSpec(SUMO_MCP_SERVER_NAME, url)).toEqual({
      transport: 'http',
      url,
    })
  })
})
