/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { isKlavisEnabled, resolveBindHost } from '../../src/lib/sumo-flags'

const saved = {
  bind: process.env.SUMO_BIND_HOST,
  klavis: process.env.SUMO_ENABLE_KLAVIS,
}

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

afterEach(() => {
  restore('SUMO_BIND_HOST', saved.bind)
  restore('SUMO_ENABLE_KLAVIS', saved.klavis)
})

describe('Sumo runtime flags', () => {
  it('binds to loopback, whatever SUMO_BIND_HOST says', () => {
    delete process.env.SUMO_BIND_HOST
    expect(resolveBindHost()).toBe('127.0.0.1')
    process.env.SUMO_BIND_HOST = '0.0.0.0'
    expect(resolveBindHost()).toBe('127.0.0.1')
  })

  it('keeps Klavis off unless SUMO_ENABLE_KLAVIS is exactly 1', () => {
    delete process.env.SUMO_ENABLE_KLAVIS
    expect(isKlavisEnabled()).toBe(false)
    process.env.SUMO_ENABLE_KLAVIS = 'true'
    expect(isKlavisEnabled()).toBe(false)
    process.env.SUMO_ENABLE_KLAVIS = '1'
    expect(isKlavisEnabled()).toBe(true)
  })
})
