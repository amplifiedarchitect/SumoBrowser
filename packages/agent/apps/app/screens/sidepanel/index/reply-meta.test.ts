import { describe, expect, it } from 'bun:test'
import type { UIMessage } from 'ai'
import {
  durationText,
  liveContextText,
  liveStepText,
  replyMeta,
  roundText,
  runText,
  stepText,
} from './reply-meta'

describe('Sumo: the line under each reply', () => {
  it('shows the context in use against the window', () => {
    expect(liveContextText(41_230, 262_144)).toBe(
      'Context 41,230 / 262,144 tokens (16%)',
    )
    expect(liveContextText(41_230, undefined)).toBe('Context 41,230 tokens')
    expect(liveContextText(undefined, 262_144)).toBeNull()
    expect(liveContextText(0, 262_144)).toBeNull()
  })

  it('shows the round from round 2 on', () => {
    expect(roundText({ round: { round: 2, of: 5 } })).toBe('Round 2 of 5')
    expect(roundText({ round: { round: 1, of: 5 } })).toBeNull()
    expect(roundText({})).toBeNull()
  })

  it('reads the metadata the server sent, or nothing', () => {
    const reply = (metadata: unknown) =>
      ({ id: 'a', role: 'assistant', parts: [], metadata }) as UIMessage
    expect(replyMeta(reply({ contextTokens: 5 }))).toEqual({ contextTokens: 5 })
    expect(replyMeta(reply(undefined))).toEqual({})
  })
})

describe('Sumo: Nerd mode lines', () => {
  it('writes durations', () => {
    expect(durationText(850)).toBe('850 ms')
    expect(durationText(1940)).toBe('1.9 s')
    expect(durationText(192_000)).toBe('3m 12s')
  })

  it('sums up a finished run', () => {
    expect(
      runText({
        run: {
          startedAt: 0,
          finishedAt: 192_000,
          steps: 61,
          inputTokens: 112_322,
          outputTokens: 1978,
        },
      }),
    ).toBe('3m 12s · 61 steps · 112,322 in / 1,978 out tokens')
    expect(runText({ run: { startedAt: 0 } })).toBeNull()
  })

  it('describes a step', () => {
    expect(
      stepText(12, { modelMs: 1900, inputTokens: 1423, outputTokens: 50 }),
    ).toBe('Step 12 · model 1.9 s · 1,423 in / 50 out tokens')
    expect(stepText(3, undefined)).toBe('Step 3')
  })

  it('says what the agent is on now', () => {
    const meta = {
      steps: { 1: { startedAt: 0, ms: 900 }, 2: { startedAt: 1000 } },
      tools: { a: { step: 2, at: 2000 } },
    }
    expect(liveStepText(meta, { a: 'act' }, 4100)).toBe(
      'Step 2 · running act, 2.1 s',
    )
    expect(liveStepText({ steps: { 2: { startedAt: 1000 } } }, {}, 4200)).toBe(
      'Step 2 · waiting for the model, 3.2 s',
    )
    expect(
      liveStepText({ steps: { 1: { startedAt: 0, ms: 5 } } }, {}, 9),
    ).toBeNull()
  })
})
