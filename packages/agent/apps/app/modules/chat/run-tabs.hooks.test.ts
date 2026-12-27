/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import { linkedTabsChange } from './run-tabs.hooks'

const chat = (tabIds: number[], conversationId = 'c1') => ({
  conversationId,
  tabIds,
})

describe('what a panel tells the server of its linked tabs', () => {
  it('nothing when it opens on a conversation, in whatever tab', () => {
    expect(linkedTabsChange(undefined, chat([7]))).toBeUndefined()
  })

  it('nothing when it moves to another conversation from history', () => {
    expect(linkedTabsChange(chat([7]), chat([7], 'c2'))).toBeUndefined()
  })

  it('a tab the user links or unlinks, against what this panel had', () => {
    expect(linkedTabsChange(chat([7]), chat([7, 9]))).toEqual({
      tabIds: [7, 9],
      was: [7],
    })
    expect(linkedTabsChange(chat([7, 9]), chat([9]))).toEqual({
      tabIds: [9],
      was: [7, 9],
    })
    expect(linkedTabsChange(chat([7]), chat([7]))).toBeUndefined()
  })
})
