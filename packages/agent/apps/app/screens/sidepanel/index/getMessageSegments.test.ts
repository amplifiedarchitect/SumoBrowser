import { describe, expect, test } from 'bun:test'
import type { UIMessage } from 'ai'
import { getMessageSegments } from './getMessageSegments'

describe('getMessageSegments', () => {
  test('keeps provider-executed tool parts regardless of call id prefix', () => {
    const message = {
      id: 'message-1',
      role: 'assistant',
      parts: [
        {
          type: 'dynamic-tool',
          toolCallId: 'acpx-call-1',
          toolName: 'browser_navigate',
          state: 'output-available',
          input: { url: 'https://example.com' },
          output: { title: 'Example' },
        },
      ],
    } as unknown as UIMessage

    expect(getMessageSegments(message, true, false)).toEqual([
      {
        type: 'tool-batch',
        key: 'message-1-tools-acpx-call-1',
        tools: [
          {
            state: 'output-available',
            toolCallId: 'acpx-call-1',
            toolName: 'browser_navigate',
            input: { url: 'https://example.com' },
            output: { title: 'Example' },
            approval: undefined,
          },
        ],
      },
    ])
  })
})

describe('run notes (bug list A1, A7)', () => {
  test('shows a mid-run message where it went in, and a stuck notice only while it is live', () => {
    const message = {
      id: 'm',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'working' },
        {
          type: 'data-steer',
          id: 's1',
          data: {
            text: 'use canvas',
            intent: 'add',
            status: 'delivered',
            step: 2,
          },
        },
        {
          type: 'data-run-stuck',
          id: 'stuck-r',
          data: { cleared: false, step: 3, tool: 'navigate', silentMs: 600000 },
        },
      ],
    } as never
    const live = getMessageSegments(message, true, true)
    expect(live.map((s) => s.type)).toEqual(['text', 'steer', 'stuck'])
    // After the run, the stuck notice is gone; the note stays.
    const done = getMessageSegments(message, true, false)
    expect(done.map((s) => s.type)).toEqual(['text', 'steer'])
  })
})
