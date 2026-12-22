/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo runtime switches. Defaults keep the server private and local; each
 * environment variable is an explicit opt-in.
 */

/**
 * Always loopback: no setting or environment variable puts
 * the agent server on another address.
 */
export function resolveBindHost(): string {
  return '127.0.0.1'
}

/**
 * Klavis managed connectors ("Connect Apps") send the install id to
 * llm.browseros.com and Klavis, so they stay off unless
 * SUMO_ENABLE_KLAVIS=1.
 */
export function isKlavisEnabled(): boolean {
  return process.env.SUMO_ENABLE_KLAVIS === '1'
}
