import { describe, expect, it } from 'bun:test'
import type { LlamaKeepAlive } from '@sumo/shared/schemas/llm'
import { keepWarmChoice } from './keep-warm'

const saved = (llamaKeepAlive: LlamaKeepAlive, llamaIdleMinutes = 15) => ({
  llamaKeepAlive,
  llamaIdleMinutes,
})

describe('keepWarmChoice', () => {
  it('keeps the three choices as they are', () => {
    for (const choice of ['session', 'turn', 'forever'] as const) {
      expect(keepWarmChoice(saved(choice))).toEqual(saved(choice))
    }
  })

  it('maps values saved by an older build onto them', () => {
    expect(keepWarmChoice(saved('30m'))).toEqual(saved('session', 30))
    expect(keepWarmChoice(saved('1h'))).toEqual(saved('session', 60))
    expect(keepWarmChoice(saved('0'))).toEqual(saved('turn'))
  })
})
