/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import {
  LAUNCH_KEY_HEADER,
  SUMO_AGENT_EXTENSION_ID,
} from '@sumo/shared/constants/agent-server'
import type { cors } from 'hono/cors'
import { logger } from '../../lib/logger'

export type CorsOptions = Parameters<typeof cors>[0]

/**
 * Sumo's agent extension (re-keyed CRX). The browser passes its ID
 * (SUMO_AGENT_EXTENSION_ID, gn sumo_agent_extension_id): Sumo's, or a
 * contributor's developer key's in a build without Sumo's key.
 */
export function agentOrigin(id = process.env.SUMO_AGENT_EXTENSION_ID): string {
  return `chrome-extension://${id && /^[a-p]{32}$/.test(id) ? id : SUMO_AGENT_EXTENSION_ID}`
}
export const SUMO_APP_ORIGIN = agentOrigin()

// Every request Sumo's agent extension makes carries this origin and is
// refused without it.
const STATIC_ALLOWED_ORIGINS = new Set<string>([SUMO_APP_ORIGIN])
const EXTENSION_PROTOCOLS = new Set(['chrome-extension:', 'moz-extension:'])

let cachedAllowedOrigins: Set<string> | null = null

/**
 * Converts configured URLs into the exact origin strings browsers send.
 * Extension origins need special handling because URL.origin is "null" for them.
 */
function normalizeTrustedOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    const isExtensionOrigin = EXTENSION_PROTOCOLS.has(url.protocol)
    const normalized = isExtensionOrigin
      ? `${url.protocol}//${url.host}`
      : url.origin

    if (normalized === 'null' || url.host.length === 0) {
      logger.warn('Ignoring invalid SUMO_TRUSTED_ORIGINS entry', {
        value,
      })
      return null
    }

    if (normalized !== value) {
      logger.warn('Normalized SUMO_TRUSTED_ORIGINS entry to origin', {
        value,
        normalized,
      })
    }

    return normalized
  } catch {
    logger.warn('Ignoring invalid SUMO_TRUSTED_ORIGINS entry', { value })
    return null
  }
}

function buildAllowedOrigins(): Set<string> {
  const fromEnv = (process.env.SUMO_TRUSTED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map(normalizeTrustedOrigin)
    .filter((value): value is string => value !== null)
  return new Set([...STATIC_ALLOWED_ORIGINS, ...fromEnv])
}

function getAllowedOrigins(): Set<string> {
  if (!cachedAllowedOrigins) {
    cachedAllowedOrigins = buildAllowedOrigins()
  }
  return cachedAllowedOrigins
}

export function resetAllowedOriginsForTesting(): void {
  cachedAllowedOrigins = null
}

export function isAllowedOrigin(origin: string): boolean {
  return getAllowedOrigins().has(origin)
}

export const defaultCorsConfig: CorsOptions = {
  origin: (origin: string | undefined) => {
    if (origin && isAllowedOrigin(origin)) return origin
    return null
  },
  allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'Accept', LAUNCH_KEY_HEADER],
  credentials: true,
}
