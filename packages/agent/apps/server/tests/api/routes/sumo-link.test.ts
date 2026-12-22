/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, it } from 'bun:test'
import {
  createSumoLinkRoutes,
  SumoLinkKey,
} from '../../../src/api/routes/sumo-link'
import { SUMO_APP_ORIGIN } from '../../../src/api/utils/cors'

const local = {
  server: { requestIP: () => ({ address: '127.0.0.1', port: 1 }) },
}
const KEY = 'ab'.repeat(32)
const NONCE = '0123456789abcdef'.repeat(2)

function routes(port = 9202) {
  const key = new SumoLinkKey()
  return { key, app: createSumoLinkRoutes({ port, key }) }
}

function giveKey(
  app: ReturnType<typeof routes>['app'],
  origin: string | undefined,
  key: unknown = KEY,
) {
  return app.request(
    '/key',
    {
      method: 'POST',
      headers: {
        Host: '127.0.0.1:9202',
        'Content-Type': 'application/json',
        ...(origin ? { Origin: origin } : {}),
      },
      body: JSON.stringify({ key }),
    },
    local,
  )
}

function prove(app: ReturnType<typeof routes>['app'], nonce = NONCE) {
  return app.request(
    `/prove?nonce=${nonce}`,
    { headers: { Host: '127.0.0.1:9202' } },
    local,
  )
}

describe('Sumo Link proof (Link security review)', () => {
  it('answers the link with the HMAC packages/link expects', async () => {
    const { app } = routes()
    expect((await giveKey(app, SUMO_APP_ORIGIN)).status).toBe(200)
    const res = await prove(app)
    expect(res.status).toBe(200)
    // The same vector as packages/link security_test.go TestAgentProofVector.
    expect(await res.json()).toEqual({
      proof: '0816d44c10dc374326219887508a04410d92ee8f6b5bd9ccad9f6722324cdba5',
    })
  })

  it('binds the answer to the port the server listens on', async () => {
    const a = routes(9202)
    const b = routes(9203)
    await giveKey(a.app, SUMO_APP_ORIGIN)
    await giveKey(b.app, SUMO_APP_ORIGIN)
    const pa = (await (await prove(a.app)).json()) as { proof: string }
    const pb = (await (await prove(b.app)).json()) as { proof: string }
    expect(pa.proof).not.toBe(pb.proof)
  })

  it('has nothing to prove before Sumo gave a key', async () => {
    const { app } = routes()
    expect((await prove(app)).status).toBe(404)
  })

  it('takes the key from Sumo’s own extension only', async () => {
    const { app, key } = routes()
    for (const origin of [
      undefined,
      'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'http://127.0.0.1:8000',
      'https://example.com',
    ]) {
      expect((await giveKey(app, origin)).status).toBe(403)
    }
    expect(key.proof(NONCE, 9202)).toBeNull()
    expect((await giveKey(app, SUMO_APP_ORIGIN, 'not-a-key')).status).toBe(400)
  })

  it('refuses a malformed nonce', async () => {
    const { app } = routes()
    await giveKey(app, SUMO_APP_ORIGIN)
    expect((await prove(app, 'x')).status).toBe(400)
  })
})
