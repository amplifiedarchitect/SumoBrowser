/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

// Release-plan §1 "Ports and keys": the agent server takes only Sumo's own
// parts. Every request needs the per-launch key the browser gave it; SumoLink's
// proof question shows only an HMAC of it.

import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test'
import { LAUNCH_KEY_HEADER } from '@sumo/shared/constants/agent-server'
import { Hono } from 'hono'
import {
  LAUNCH_KEY_PROOF_HEADER,
  launchKeyProof,
  MCP_PORT_KEY_HEADER,
} from '../../../src/api/middleware/require-launch-key'
import { KlavisService } from '../../../src/api/services/klavis'
import type { Env } from '../../../src/api/types'
import { setServerKeys } from '../../../src/lib/server-keys'

mock.module('../../../src/lib/mcp-manager', () => ({
  humaniseInstallError: (err: unknown) => ({
    message: err instanceof Error ? err.message : String(err),
    status: 500,
  }),
  installInto: mock(async () => ({ success: true })),
  listAgents: mock(async () => []),
  uninstallFrom: mock(async () => ({ success: true })),
}))

const { createApiRoutes } = await import('../../../src/api/routes')

const KEY = 'c3'.repeat(32)
const PORT_KEY = 'e5'.repeat(32)

function createTestApp() {
  return createApiRoutes({
    agentRoutes: new Hono<Env>(),
    config: {
      port: 32123,
      version: '0.0.0-test',
      browser: { isCdpConnected: () => false },
      browserSession: {},
      executionDir: '/tmp/sumo-test',
      resourcesDir: '/tmp/sumo-resources',
      aiSdkDevtoolsEnabled: false,
    } as never,
    klavis: new KlavisService({ sumoId: null }),
    onShutdown: () => {},
    tokenManager: null,
  })
}

const localServer = {
  server: { requestIP: () => ({ address: '127.0.0.1' }) },
} as never

describe('the launch key', () => {
  beforeAll(() => setServerKeys({ launchKey: KEY, mcpPort: null }))
  afterAll(() => setServerKeys({ launchKey: null, mcpPort: null }))

  it('every route refuses a request without it', async () => {
    const app = createTestApp()
    const asks: Array<[string, string]> = [
      ['GET', '/health'],
      ['GET', '/system/health'],
      ['GET', '/status'],
      ['POST', '/shutdown'],
      ['POST', '/mcp'],
      ['GET', '/mcp-manager/tools'],
      ['POST', '/chat'],
      ['GET', '/providers'],
      ['POST', '/sumo-link/key'],
      ['GET', `/sumo-link/prove?nonce=${'0'.repeat(32)}`],
      ['GET', '/no-such-route'],
    ]
    for (const [method, path] of asks) {
      for (const headers of [
        {},
        { [LAUNCH_KEY_HEADER]: 'c3'.repeat(31) },
        { [LAUNCH_KEY_HEADER]: `${KEY}x` },
        { Authorization: `Bearer ${KEY}` },
      ]) {
        const res = await app.request(
          path,
          { method, headers: headers as Record<string, string> },
          localServer,
        )
        expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 401`)
      }
    }
  })

  it('opens the server to Sumo with it', async () => {
    const res = await createTestApp().request(
      '/system/health',
      { headers: { [LAUNCH_KEY_HEADER]: KEY } },
      localServer,
    )
    expect(res.status).toBe(200)
  })

  it("answers SumoLink's proof question with the HMAC, never a wrong one", async () => {
    const app = createTestApp()
    const nonce = 'ab'.repeat(16)
    const ok = await app.request(
      `/sumo-link/prove?nonce=${nonce}`,
      { headers: { [LAUNCH_KEY_PROOF_HEADER]: launchKeyProof(KEY, nonce) } },
      localServer,
    )
    // Past the key: the route's own checks answer now.
    expect(ok.status).not.toBe(401)
    const wrongNonce = await app.request(
      `/sumo-link/prove?nonce=${'cd'.repeat(16)}`,
      { headers: { [LAUNCH_KEY_PROOF_HEADER]: launchKeyProof(KEY, nonce) } },
      localServer,
    )
    expect(wrongNonce.status).toBe(401)
    // The proof opens only the proof question.
    const elsewhere = await app.request(
      `/system/health?nonce=${nonce}`,
      { headers: { [LAUNCH_KEY_PROOF_HEADER]: launchKeyProof(KEY, nonce) } },
      localServer,
    )
    expect(elsewhere.status).toBe(401)
  })
})

// 9200 serves no /mcp once the MCP port has it: with the launch key alone
// (the extension, SumoLink) /mcp is not there; only the browser's MCP port,
// which adds its own secret, reaches it.
describe('/mcp only through the MCP port', () => {
  beforeAll(() =>
    setServerKeys({ launchKey: KEY, mcpPortKey: PORT_KEY, mcpPort: null }),
  )
  afterAll(() => setServerKeys({ launchKey: null, mcpPort: null }))

  const initialize = {
    method: 'POST',
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 't', version: '1' },
      },
    }),
  }

  it('the launch key alone does not reach /mcp', async () => {
    const app = createTestApp()
    for (const path of ['/mcp', '/mcp?structured=1', '/mcp/']) {
      for (const extra of [{}, { [MCP_PORT_KEY_HEADER]: 'e5'.repeat(31) }]) {
        const res = await app.request(
          path,
          {
            ...initialize,
            headers: {
              [LAUNCH_KEY_HEADER]: KEY,
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              ...extra,
            },
          },
          localServer,
        )
        expect(`${path} ${res.status}`).toBe(`${path} 404`)
      }
    }
  })

  it('the MCP port reaches /mcp; other routes need no port secret', async () => {
    const app = createTestApp()
    const viaPort = await app.request(
      '/mcp',
      {
        ...initialize,
        headers: {
          [LAUNCH_KEY_HEADER]: KEY,
          [MCP_PORT_KEY_HEADER]: PORT_KEY,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
      },
      localServer,
    )
    expect(viaPort.status).not.toBe(404)
    expect(viaPort.status).not.toBe(401)
    const health = await app.request(
      '/system/health',
      { headers: { [LAUNCH_KEY_HEADER]: KEY } },
      localServer,
    )
    expect(health.status).toBe(200)
    // /mcp-manager is a different route, not /mcp.
    const manager = await app.request(
      '/mcp-manager/agents',
      { headers: { [LAUNCH_KEY_HEADER]: KEY } },
      localServer,
    )
    expect(manager.status).not.toBe(404)
  })
})
