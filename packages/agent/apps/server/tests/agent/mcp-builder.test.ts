import { describe, expect, it } from 'bun:test'
import { buildInternalBrowserMcpSpec } from '../../src/agent/mcp-builder'
import { SUMO_TOOL_LEASE_HEADER } from '../../src/api/routes/mcp'
import { buildAcpMcpServers } from '../../src/lib/agents/acp/mcp-servers'
import { setServerKeys } from '../../src/lib/server-keys'

describe('buildInternalBrowserMcpSpec', () => {
  it('builds the required read-only loopback MCP connection', () => {
    expect(
      buildInternalBrowserMcpSpec({
        serverPort: 32123,
        leaseToken: 'lease-token',
        readOnly: true,
      }),
    ).toEqual({
      name: 'sumo',
      url: 'http://127.0.0.1:32123/mcp?structured=1&read_only=1',
      transport: 'streamable-http',
      headers: { [SUMO_TOOL_LEASE_HEADER]: 'lease-token' },
      required: true,
    })
  })

  it('does not request the narrow catalogue for an agent-mode lease', () => {
    expect(
      buildInternalBrowserMcpSpec({
        serverPort: 32123,
        leaseToken: 'lease-token',
        readOnly: false,
      }).url,
    ).toBe('http://127.0.0.1:32123/mcp?structured=1')
  })
})

// Release-plan §1 "Ports and keys": the agent server serves /mcp to the
// browser's MCP port alone, so Sumo's own agent and the coding agents Sumo
// launches both get the MCP port's URL with the user's key, as any MCP client.
describe('the keys on the MCP connections', () => {
  const launchKey = 'd4'.repeat(32)
  const mcpKey = `sumo_${'k'.repeat(43)}`

  it("sends Sumo's own agent through the MCP port with the key", () => {
    setServerKeys({ launchKey, mcpPort: { port: 9000, key: mcpKey } })
    try {
      const spec = buildInternalBrowserMcpSpec({
        serverPort: 32123,
        leaseToken: 'lease-token',
        readOnly: false,
      })
      expect(spec.url).toBe('http://127.0.0.1:9000/mcp?structured=1')
      expect(spec.headers).toEqual({
        [SUMO_TOOL_LEASE_HEADER]: 'lease-token',
        Authorization: `Bearer ${mcpKey}`,
      })
      expect(JSON.stringify(spec)).not.toContain(launchKey)
    } finally {
      setServerKeys({ launchKey: null, mcpPort: null })
    }
  })

  it('a development server with no MCP port calls itself with the launch key', () => {
    setServerKeys({ launchKey, mcpPort: null })
    try {
      const spec = buildInternalBrowserMcpSpec({
        serverPort: 32123,
        leaseToken: 'lease-token',
        readOnly: false,
      })
      expect(spec.url).toBe('http://127.0.0.1:32123/mcp?structured=1')
      expect(spec.headers).toEqual({
        [SUMO_TOOL_LEASE_HEADER]: 'lease-token',
        'X-Sumo-Key': launchKey,
      })
    } finally {
      setServerKeys({ launchKey: null, mcpPort: null })
    }
  })

  it('gives a coding agent the MCP port and the key, never the launch key', () => {
    setServerKeys({ launchKey, mcpPort: { port: 9000, key: mcpKey } })
    try {
      const sumo = buildAcpMcpServers({
        serverPort: 32123,
        browserToolLeaseToken: 'lease-token',
        readOnly: true,
      })[0]
      expect(sumo?.url).toBe('http://127.0.0.1:9000/mcp?read_only=1')
      expect(sumo?.headers).toEqual({
        [SUMO_TOOL_LEASE_HEADER]: 'lease-token',
        Authorization: `Bearer ${mcpKey}`,
      })
      expect(JSON.stringify(sumo)).not.toContain(launchKey)
    } finally {
      setServerKeys({ launchKey: null, mcpPort: null })
    }
  })
})
