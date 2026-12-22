/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { describe, expect, it } from 'bun:test'
import { safeToReload } from './apply-update'

describe('safeToReload', () => {
  it('reloads only when no thread runs and no panel or popup is open', () => {
    expect(safeToReload([], [])).toBe(true)
    expect(safeToReload([{ conversationId: 'c', runId: 'r' }], [])).toBe(false)
    expect(safeToReload([], [{ contextType: 'SIDE_PANEL' }])).toBe(false)
  })
})
