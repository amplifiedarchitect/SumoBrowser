import { describe, expect, it } from 'bun:test'
import { dismissedForGood, resolveImportHint } from './import-hint.helpers'

const DAY = 24 * 60 * 60 * 1000
const NOW = 1_800_000_000_000

function profile(chainId: string | null, dismissed: number | null = null) {
  const state = { dismissed }
  const show = (now = NOW) =>
    resolveImportHint(
      {
        dismissedAt: async () => state.dismissed,
        dismiss: async (at) => {
          state.dismissed = at
        },
        syncStatus: async () => {
          if (chainId === null) throw new Error('no sync here')
          return { chainId }
        },
      },
      now,
    )
  return { state, show }
}

describe('the import prompt', () => {
  it('shows without sync, and again a week after it was closed', async () => {
    expect(await profile('').show()).toBe(true)
    expect(await profile(null).show()).toBe(true)
    expect(await profile('', NOW - 6 * DAY).show()).toBe(false)
    expect(await profile('', NOW - 8 * DAY).show()).toBe(true)
    expect(await profile('', dismissedForGood(NOW)).show()).toBe(false)
  })

  it('never shows once the profile syncs, also after sync ends', async () => {
    const { state, show } = profile('a'.repeat(64))
    expect(await show()).toBe(false)
    expect(state.dismissed).toBe(dismissedForGood(NOW))
    expect(await profile('', state.dismissed).show(NOW + 400 * DAY)).toBe(false)
  })
})
