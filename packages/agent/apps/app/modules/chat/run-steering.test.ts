/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import type { UIMessage } from 'ai'
import {
  guessSteerIntent,
  isLostStream,
  parseTurnRunning,
  replyHasWork,
  undeliveredSteerTexts,
} from './run-steering'

describe('run steering (bug list A2, A5, A7)', () => {
  it('reads the server 409 for a running turn', () => {
    expect(
      parseTurnRunning(
        new Error(
          '{"error":"An agent turn is already running","code":"turn_running","runId":"r1","steerable":true}',
        ),
      ),
    ).toEqual({ runId: 'r1', steerable: true })
    expect(parseTurnRunning(new Error('Failed to fetch'))).toBeUndefined()
    expect(parseTurnRunning(new Error('{"error":"other"}'))).toBeUndefined()
  })

  it('a reply did work when a tool ran or it said something beyond the note', () => {
    const note: UIMessage = {
      id: 'a',
      role: 'assistant',
      parts: [
        {
          type: 'text',
          text: '(This turn did not finish: the assistant stopped before its answer. Send a message to continue.)',
        },
      ],
    }
    expect(replyHasWork(note)).toBe(false)
    const tool = {
      ...note,
      parts: [
        {
          type: 'tool-download',
          toolCallId: 't',
          state: 'output-available',
          input: {},
          output: 'ok',
        },
        ...note.parts,
      ],
    } as UIMessage
    expect(replyHasWork(tool)).toBe(true)
  })

  it('a message that never joined the turn is sent after it', () => {
    const reply = {
      id: 'a',
      role: 'assistant',
      parts: [
        {
          type: 'data-steer',
          id: 's1',
          data: { text: 'joined', intent: 'add', status: 'delivered', step: 1 },
        },
        {
          type: 'data-steer',
          id: 's2',
          data: { text: 'too late', intent: 'add', status: 'queued' },
        },
      ],
    } as unknown as UIMessage
    expect(undeliveredSteerTexts(reply)).toEqual(['too late'])
  })

  it('guesses a change of course for the user to confirm', () => {
    expect(guessSteerIntent('also add a score counter')).toBe('add')
    expect(guessSteerIntent('stop, do this instead: a puzzle')).toBe('pivot')
  })
})

describe('isLostStream', () => {
  it('is true when the server itself went away mid-run', () => {
    expect(isLostStream(new TypeError('network error'))).toBe(true)
    expect(isLostStream(new TypeError('Failed to fetch'))).toBe(true)
  })

  it('is false for errors the server or the model reported', () => {
    expect(isLostStream(new Error('Model returned 500: out of memory'))).toBe(
      false,
    )
    expect(
      isLostStream(new Error('{"code":"turn_running","steerable":true}')),
    ).toBe(false)
    expect(isLostStream(undefined)).toBe(false)
  })
})
