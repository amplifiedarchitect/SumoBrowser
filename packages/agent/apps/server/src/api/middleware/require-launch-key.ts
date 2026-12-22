/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { LAUNCH_KEY_HEADER } from '@sumo/shared/constants/agent-server'
import type { MiddlewareHandler } from 'hono'

/**
 * This server serves `/mcp` only to the browser's MCP port (9200 serves no
 * `/mcp` once the MCP port has it): the port adds this header with a second
 * per-launch secret that only the browser and this server hold
 * (SUMO_MCP_PORT_KEY), not the extension or SumoLink.
 */
export const MCP_PORT_KEY_HEADER = 'X-Sumo-Mcp-Port'
const MCP_PATH_RE = /^\/mcp(\/|$)/

/**
 * SumoLink's proof question carries only this HMAC of the key over its nonce:
 * whatever holds the agent port has not proved itself yet, so the link never
 * sends it the key itself (packages/link internal/link/agent.go).
 */
export const LAUNCH_KEY_PROOF_HEADER = 'X-Sumo-Key-Proof'
const LAUNCH_PROOF_PREFIX = 'sumo-launch-key-proof|'
const PROVE_PATH = '/sumo-link/prove'

export const LAUNCH_KEY_RE = /^[0-9a-f]{64}$/

function sameSecret(got: string | undefined, want: string): boolean {
  if (!got) return false
  const a = Buffer.from(got)
  const b = Buffer.from(want)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function launchKeyProof(key: string, nonce: string): string {
  return createHmac('sha256', key)
    .update(`${LAUNCH_PROOF_PREFIX}${nonce}`)
    .digest('hex')
}

/**
 * Refuses every request without the launch key (401), before any route or
 * other middleware runs, and `/mcp` that did not come through the MCP port
 * (404). `launchKey` null means a development server started by hand with no
 * browser behind it: everything passes (main.ts warns).
 */
export function requireLaunchKey(
  launchKey: string | null,
  mcpPortKey: string | null = null,
): MiddlewareHandler {
  return async (c, next) => {
    if (launchKey === null) return next()
    if (sameSecret(c.req.header(LAUNCH_KEY_HEADER), launchKey)) {
      if (
        mcpPortKey !== null &&
        MCP_PATH_RE.test(c.req.path) &&
        !sameSecret(c.req.header(MCP_PORT_KEY_HEADER), mcpPortKey)
      ) {
        return c.json(
          {
            error: {
              name: 'NotFound',
              message:
                "Sumo's MCP server is available on its MCP port and requires its key.",
              code: 'MCP_ON_MCP_PORT',
              statusCode: 404,
            },
          },
          404,
        )
      }
      return next()
    }
    if (c.req.method === 'GET' && c.req.path === PROVE_PATH) {
      const nonce = c.req.query('nonce') ?? ''
      const proof = c.req.header(LAUNCH_KEY_PROOF_HEADER)
      if (
        /^[0-9a-f]{32}$/.test(nonce) &&
        sameSecret(proof, launchKeyProof(launchKey, nonce))
      ) {
        return next()
      }
    }
    return c.json(
      {
        error: {
          name: 'Unauthorized',
          message: 'This server accepts requests only from Sumo.',
          code: 'LAUNCH_KEY_REQUIRED',
          statusCode: 401,
        },
      },
      401,
    )
  }
}
