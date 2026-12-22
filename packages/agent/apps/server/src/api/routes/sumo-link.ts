/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { createHmac } from 'node:crypto'
import { Hono } from 'hono'
import type { Env } from '../types'
import { SUMO_APP_ORIGIN } from '../utils/cors'
import { isLocalhostRequest } from '../utils/security'

/**
 * Sumo Link's proof that this server is the PC's Sumo. The link forwards a paired phone's chat, its id and its
 * browser's port only to a server that proves it holds the link's key: with
 * Sumo closed, any program (another Sumo too) could hold the agent port.
 *
 * - POST /sumo-link/key {key}: Sumo's own extension gives the key it got from
 *   the link's control API (lib/sumo/link-agent-target.ts). Kept in memory.
 * - GET /sumo-link/prove?nonce=<hex>: HMAC-SHA256 with the key over
 *   "sumo-link-agent-proof|<nonce>|<port>", the port this server listens on,
 *   so a program on a stale port that relays the question here fails.
 *
 * The other half: packages/link internal/link/agent.go (proveAgent).
 */
const PROOF_PREFIX = 'sumo-link-agent-proof|'
const KEY_RE = /^[0-9a-f]{64}$/
const NONCE_RE = /^[0-9a-f]{32}$/

export class SumoLinkKey {
  private key: string | null = null

  set(key: string): void {
    this.key = key
  }

  /** The answer to the link's question; null until the extension gave a key. */
  proof(nonce: string, port: number): string | null {
    if (!this.key) return null
    return createHmac('sha256', this.key)
      .update(`${PROOF_PREFIX}${nonce}|${port}`)
      .digest('hex')
  }
}

export function createSumoLinkRoutes(deps: {
  port: number
  key?: SumoLinkKey
}) {
  const key = deps.key ?? new SumoLinkKey()
  return new Hono<Env>()
    .post('/key', async (c) => {
      // Sumo's extension only: another local page or extension must not be
      // able to swap the key (a phone's chats would stop until it is fixed).
      if (
        !isLocalhostRequest(c) ||
        c.req.header('origin') !== SUMO_APP_ORIGIN
      ) {
        return c.json({ error: 'Forbidden' }, 403)
      }
      const body = (await c.req.json().catch(() => null)) as {
        key?: unknown
      } | null
      if (typeof body?.key !== 'string' || !KEY_RE.test(body.key)) {
        return c.json({ error: 'key must be 64 hex characters' }, 400)
      }
      key.set(body.key)
      return c.json({ ok: true })
    })
    .get('/prove', (c) => {
      if (!isLocalhostRequest(c)) return c.json({ error: 'Forbidden' }, 403)
      const nonce = c.req.query('nonce') ?? ''
      if (!NONCE_RE.test(nonce)) {
        return c.json({ error: 'nonce must be 32 hex characters' }, 400)
      }
      const proof = key.proof(nonce, deps.port)
      c.header('Cache-Control', 'no-store')
      if (!proof)
        return c.json({ error: 'SumoLink has not provided a key yet' }, 404)
      return c.json({ proof })
    })
}
