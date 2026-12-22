import { describe, expect, it } from 'bun:test'
import { shouldShowChangelog } from './changelog-config'

describe('changelog (Sumo)', () => {
  it('never opens the Sumo changelog after an update', () => {
    for (const version of ['0.0.52', '0.0.55', '0.0.161']) {
      expect(shouldShowChangelog(version)).toBe(false)
    }
  })
})
