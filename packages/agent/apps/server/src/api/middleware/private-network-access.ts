/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { MiddlewareHandler } from 'hono'

const PNA_HEADER = 'Access-Control-Allow-Private-Network'

/**
 * Sumo: opts every response, preflights included, into Chromium's Private /
 * Local Network Access so the extension's calls to this loopback server are
 * not blocked. hono's cors() does not emit the header. Set before `next()` so
 * the cors preflight response (built from c.res headers) carries it too.
 */
export function allowPrivateNetworkAccess(): MiddlewareHandler {
  return async (c, next) => {
    c.header(PNA_HEADER, 'true')
    await next()
    if (c.res.headers.has(PNA_HEADER)) return
    try {
      c.res.headers.set(PNA_HEADER, 'true')
    } catch {
      // Immutable (proxied) response headers: nothing to add.
    }
  }
}
