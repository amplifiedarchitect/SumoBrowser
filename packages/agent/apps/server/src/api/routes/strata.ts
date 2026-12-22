/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: load state, "Load" and "Unload now" for a Strata or SumoServe server
 * behind those providers, proxied server-side so the extension never needs
 * network access of its own. Both answer GET /health ({ service: 'strata' or
 * 'sumo-run', loaded, model }), POST /load and POST /unload; the last two take
 * JSON from a client with no Origin, which this server is. Their own idle timer
 * (--idle-unload) is its keep-alive: Sumo only reads it, never sets it.
 */

import { zValidator } from '@hono/zod-validator'
import {
  STRATA_DEFAULT_BASE_URL,
  STRATA_SERVICES,
} from '@sumo/shared/constants/urls'
import { Hono } from 'hono'
import { z } from 'zod'
import { logger } from '../../lib/logger'
import { normalizeProviderBaseUrl } from '../../lib/url-normalize'

const STATUS_TIMEOUT_MS = 10_000
/** A cold load of a large MoE model can take minutes; /load returns when ready. */
const LOAD_TIMEOUT_MS = 15 * 60_000

const StrataControlSchema = z.object({
  /** The Strata provider's base URL, e.g. http://127.0.0.1:8080/v1. */
  baseUrl: z.string().url().optional(),
})

export interface StrataStatus {
  supported: boolean
  reason?: string
  loaded?: boolean
  model?: string | null
  family?: string | null
}

interface StrataHealth {
  service?: unknown
  loaded?: unknown
  model?: unknown
  family?: unknown
}

function runtimeOrigin(baseUrl: string | undefined): string {
  return normalizeProviderBaseUrl(baseUrl || STRATA_DEFAULT_BASE_URL)
    .replace(/\/+$/, '')
    .replace(/\/v1$/, '')
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

/** The message of a Strata error body ({ error: { message } }), if any. */
async function strataError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown } }
    const message = body?.error?.message
    if (typeof message === 'string' && message) return message
  } catch {
    // not JSON: fall through to the status
  }
  return `status ${res.status}`
}

async function readStatus(origin: string): Promise<StrataStatus> {
  try {
    const res = await fetch(`${origin}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
    })
    if (!res.ok) return { supported: false, reason: `status ${res.status}` }
    const health = (await res.json()) as StrataHealth
    if (!STRATA_SERVICES.includes(health?.service as string)) {
      return { supported: false, reason: 'not a SumoServe or Strata server' }
    }
    return {
      supported: true,
      loaded: health.loaded === true,
      model: typeof health.model === 'string' ? health.model : null,
      family: typeof health.family === 'string' ? health.family : null,
    }
  } catch (error) {
    return { supported: false, reason: errorMessage(error, 'unreachable') }
  }
}

function control(origin: string, path: '/load' | '/unload', ms: number) {
  return fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(ms),
  })
}

export function createStrataRoutes() {
  return new Hono()
    .get('/status', zValidator('query', StrataControlSchema), async (c) => {
      const origin = runtimeOrigin(c.req.valid('query').baseUrl)
      const status = await readStatus(origin)
      if (!status.supported) {
        logger.warn('strata status probe failed', {
          origin,
          reason: status.reason,
        })
      }
      return c.json(status)
    })
    .post('/load', zValidator('json', StrataControlSchema), async (c) => {
      const origin = runtimeOrigin(c.req.valid('json').baseUrl)
      try {
        const res = await control(origin, '/load', LOAD_TIMEOUT_MS)
        if (!res.ok) {
          return c.json({ loaded: false, reason: await strataError(res) }, 502)
        }
      } catch (error) {
        return c.json(
          { loaded: false, reason: errorMessage(error, 'unreachable') },
          502,
        )
      }
      // Say loaded only when Strata says so.
      const status = await readStatus(origin)
      if (!status.loaded) {
        return c.json(
          {
            loaded: false,
            reason: 'SumoServe did not confirm that the model loaded',
          },
          502,
        )
      }
      logger.info('strata model loaded', { origin, model: status.model })
      return c.json({ loaded: true, model: status.model ?? null })
    })
    .post('/unload', zValidator('json', StrataControlSchema), async (c) => {
      const origin = runtimeOrigin(c.req.valid('json').baseUrl)
      try {
        const res = await control(origin, '/unload', STATUS_TIMEOUT_MS)
        if (res.status === 409) {
          return c.json(
            {
              unloaded: false,
              reason: 'a request is in progress. Try again when it finishes',
            },
            409,
          )
        }
        if (!res.ok) {
          return c.json(
            { unloaded: false, reason: await strataError(res) },
            502,
          )
        }
      } catch (error) {
        return c.json(
          { unloaded: false, reason: errorMessage(error, 'unreachable') },
          502,
        )
      }
      // Say unloaded only when Strata says so.
      const status = await readStatus(origin)
      if (!status.supported || status.loaded) {
        return c.json(
          {
            unloaded: false,
            reason: status.reason ?? 'SumoServe still reports the model loaded',
          },
          502,
        )
      }
      logger.info('strata model unloaded', { origin })
      return c.json({ unloaded: true })
    })
}
