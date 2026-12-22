/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, it } from 'bun:test'
import { makeNewMcpKey, maskMcpKey } from './mcp-key'

describe('the MCP key in Settings', () => {
  it('New key asks the browser for one and waits until it is there', async () => {
    const old = `sumo_${'a'.repeat(43)}`
    const fresh = `sumo_${'b'.repeat(43)}`
    const reads = [old, '', fresh]
    let cleared = 0
    const key = await makeNewMcpKey(old, {
      clear: async () => {
        cleared++
      },
      read: async () => reads.shift() ?? fresh,
      sleep: async () => {},
    })
    expect(cleared).toBe(1)
    expect(key).toBe(fresh)
  })

  it('fails when the browser makes none', async () => {
    const old = `sumo_${'a'.repeat(43)}`
    await expect(
      makeNewMcpKey(old, {
        clear: async () => {},
        read: async () => old,
        sleep: async () => {},
      }),
    ).rejects.toThrow()
  })

  it('shows only the start and end of the key', () => {
    const key = `sumo_${'x'.repeat(39)}WXYZ`
    expect(maskMcpKey(key)).toBe('sumo_xx…WXYZ')
    expect(maskMcpKey(key)).not.toContain('x'.repeat(10))
  })
})
