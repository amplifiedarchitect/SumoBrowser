/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import type { ModelMessage } from 'ai'
import { createReplyMetadata } from '../../src/agent/message-metadata'
import {
  createStepRounds,
  repeatedAction,
  roundCheckText,
} from '../../src/agent/step-rounds'

const move = (key: string) => ({
  toolCalls: [{ toolName: 'act', input: { action: 'press', key } }],
})

function history(n: number): ModelMessage[] {
  return Array.from({ length: n }, (_, i) => ({
    role: i % 2 === 0 ? ('assistant' as const) : ('user' as const),
    content: `m${i}`,
  }))
}

describe('Sumo: step-cap rounds', () => {
  it('runs up to five rounds of the step budget', () => {
    const rounds = createStepRounds({ roundSteps: 100, maxRounds: 5 })
    expect(rounds.totalSteps).toBe(500)
    expect(rounds.round).toBe(1)
  })

  it('asks for the check once a round ends, and keeps it in place', () => {
    const rounds = createStepRounds({ roundSteps: 3, maxRounds: 5 })
    const steps = [move('Up'), move('Left'), move('Up')]
    expect(rounds.prepare(history(2), [])).toEqual(history(2))
    expect(rounds.prepare(history(5), steps.slice(0, 2))).toEqual(history(5))

    const atEnd = rounds.prepare(history(7), steps)
    expect(rounds.round).toBe(2)
    expect(atEnd).toHaveLength(8)
    expect(atEnd[7]).toEqual({
      role: 'user',
      content: roundCheckText(2, 5, 3, undefined),
    })
    expect(String(atEnd[7]?.content)).toContain('round 2 of 5')
    expect(String(atEnd[7]?.content)).toContain("Is the user's goal met?")

    // Two steps later the check is still where it was asked.
    const later = rounds.prepare(history(11), [...steps, move('Down')])
    expect(later).toHaveLength(12)
    expect(later[7]).toEqual(atEnd[7])
    expect(later.slice(0, 7)).toEqual(history(7))
  })

  it('says so when the last actions repeat (a loop)', () => {
    const same = [move('Up'), move('Up'), move('Up')]
    expect(repeatedAction(same)).toBe('act {"action":"press","key":"Up"}')
    expect(repeatedAction([move('Up'), move('Left'), move('Up')])).toBe(
      undefined,
    )
    expect(repeatedAction(same.slice(0, 2))).toBeUndefined()
    const rounds = createStepRounds({ roundSteps: 3, maxRounds: 5 })
    const check = rounds.prepare(history(7), same)
    expect(String(check[7]?.content)).toContain('that is a loop')
  })

  it('stops adding rounds at the last one', () => {
    const rounds = createStepRounds({ roundSteps: 1, maxRounds: 2 })
    rounds.prepare(history(1), [])
    rounds.prepare(history(3), [move('a')])
    expect(rounds.round).toBe(2)
    const end = rounds.prepare(history(5), [move('a'), move('b')])
    expect(rounds.round).toBe(2)
    expect(end).toHaveLength(6)
  })

  it('starts each turn in round 1', () => {
    const rounds = createStepRounds({ roundSteps: 1, maxRounds: 5 })
    rounds.prepare(history(3), [move('a')])
    expect(rounds.round).toBe(2)
    expect(rounds.prepare(history(4), [])).toEqual(history(4))
    expect(rounds.round).toBe(1)
  })
})

describe('Sumo: reply metadata', () => {
  function reply(round?: { round: number; maxRounds: number }) {
    let t = 1000
    return createReplyMetadata(
      () => round,
      () => (t += 100),
    )
  }

  it('carries the round from round 2 on', () => {
    expect(reply({ round: 2, maxRounds: 5 })({ type: 'start-step' })).toEqual({
      steps: { 1: { startedAt: 1100 } },
      round: { round: 2, of: 5 },
    })
    expect(reply({ round: 1, maxRounds: 5 })({ type: 'start-step' })).toEqual({
      steps: { 1: { startedAt: 1100 } },
    })
  })

  it('carries the context in use at each step end', () => {
    const meta = reply()
    meta({ type: 'start-step' })
    expect(
      meta({
        type: 'finish-step',
        usage: { inputTokens: 41_000, outputTokens: 230 },
      }),
    ).toMatchObject({ contextTokens: 41_230 })
    expect(meta({ type: 'finish-step', usage: {} })).not.toHaveProperty(
      'contextTokens',
    )
    expect(meta({ type: 'text-delta' })).toBeUndefined()
  })

  it('times the run, each step, the model and each tool call', () => {
    const meta = reply()
    expect(meta({ type: 'start' })).toEqual({ run: { startedAt: 1100 } })
    meta({ type: 'start-step' }) // 1200
    expect(meta({ type: 'tool-call', toolCallId: 'a' })).toEqual({
      tools: { a: { step: 1, at: 1300 } },
    })
    expect(meta({ type: 'tool-result', toolCallId: 'a' })).toEqual({
      tools: { a: { ms: 100 } },
    })
    expect(
      meta({
        type: 'finish-step',
        usage: { inputTokens: 1423, outputTokens: 50 },
      }),
    ).toEqual({
      steps: {
        1: { ms: 300, modelMs: 100, inputTokens: 1423, outputTokens: 50 },
      },
      contextTokens: 1473,
    })
    expect(
      meta({
        type: 'finish',
        totalUsage: { inputTokens: 9000, outputTokens: 80 },
      }),
    ).toEqual({
      run: { finishedAt: 1600, steps: 1, inputTokens: 9000, outputTokens: 80 },
    })
  })
})
