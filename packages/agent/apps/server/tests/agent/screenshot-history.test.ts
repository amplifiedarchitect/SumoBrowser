/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import type { ModelMessage } from 'ai'
import { normalizeMessagesForModel } from '../../src/agent/message-normalization'
import {
  buildViewScreenshotTool,
  keepNewestScreenshot,
  screenshotMarker,
  VIEW_SCREENSHOT_TOOL,
} from '../../src/agent/screenshot-history'

function image(data: string) {
  return {
    type: 'file' as const,
    data: { type: 'data' as const, data },
    mediaType: 'image/jpeg',
  }
}

/** One step: the model calls a tool and gets its result back. */
function step(
  id: string,
  toolName: string,
  value: Array<{ type: 'text'; text: string } | ReturnType<typeof image>>,
): ModelMessage[] {
  return [
    {
      role: 'assistant',
      content: [{ type: 'tool-call', toolCallId: id, toolName, input: {} }],
    },
    {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: id,
          toolName,
          output: { type: 'content', value },
        },
      ],
    },
  ]
}

function shot(id: string, time: string, data: string): ModelMessage[] {
  return step(id, 'screenshot', [
    { type: 'text', text: `Screenshot of play2048.co, ${time}` },
    image(data),
  ])
}

function outputOf(message: ModelMessage | undefined) {
  if (message?.role !== 'tool') throw new Error('not a tool message')
  const part = message.content[0]
  if (part?.type !== 'tool-result') throw new Error('not a tool result')
  return part.output
}

const user: ModelMessage = { role: 'user', content: 'Play 2048 to 300' }

describe('Sumo: only the newest screenshot goes to the model', () => {
  it('turns every older screenshot into a fixed marker, keeps all whole', () => {
    const messages: ModelMessage[] = [
      user,
      ...shot('a', '18:52', 'AAA'),
      ...step('b', 'act', [{ type: 'text', text: 'pressed ArrowUp' }]),
      ...shot('c', '18:53', 'BBB'),
      ...shot('d', '18:54', 'CCC'),
    ]
    const before = JSON.stringify(messages)
    const { messages: sent, kept } = keepNewestScreenshot(messages)

    expect(outputOf(sent[2])).toEqual({
      type: 'content',
      value: [
        {
          type: 'text',
          text: '[Screenshot 1, play2048.co 18:52, kept: not shown again]',
        },
      ],
    })
    expect(outputOf(sent[6])).toEqual({
      type: 'content',
      value: [
        {
          type: 'text',
          text: '[Screenshot 2, play2048.co 18:53, kept: not shown again]',
        },
      ],
    })
    // The newest keeps its line and its image.
    expect(outputOf(sent[8])).toEqual(outputOf(messages[8]))
    // The other steps are the same objects; the chat's history is untouched.
    expect(sent[4]).toBe(messages[4])
    expect(JSON.stringify(messages)).toBe(before)
    expect([...kept.keys()]).toEqual([1, 2, 3])
    expect(kept.get(1)?.images).toEqual([image('AAA')])
    expect(kept.get(2)?.label).toBe('play2048.co 18:53')
  })

  it('writes the same marker at every step, so the prompt cache holds', () => {
    const two = [user, ...shot('a', '18:52', 'AAA'), ...shot('b', '18:53', 'B')]
    const three = [...two, ...shot('c', '18:54', 'C')]
    const first = keepNewestScreenshot(two).messages[2]
    const later = keepNewestScreenshot(three).messages[2]
    expect(later).toEqual(first)
    expect(screenshotMarker({ number: 4 })).toBe(
      '[Screenshot 4, kept: not shown again]',
    )
  })

  it('changes nothing with one screenshot or none', () => {
    const none = [user, ...step('a', 'act', [{ type: 'text', text: 'ok' }])]
    expect(keepNewestScreenshot(none).messages).toBe(none)
    const one = [user, ...shot('a', '18:52', 'AAA')]
    expect(keepNewestScreenshot(one).messages).toBe(one)
  })

  it('shows a kept shot again only in the step that asked for it', () => {
    const view = step('v', VIEW_SCREENSHOT_TOOL, [
      { type: 'text', text: 'Screenshot 1 (play2048.co 18:52):' },
      image('AAA'),
    ])
    const asked = [
      user,
      ...shot('a', '18:52', 'AAA'),
      ...shot('b', '18:53', 'BBB'),
      ...view,
    ]
    const now = keepNewestScreenshot(asked)
    // Numbers count page screenshots only.
    expect([...now.kept.keys()]).toEqual([1, 2])
    expect(outputOf(now.messages[6])).toEqual(outputOf(view[1]))
    expect(outputOf(now.messages[4])).toEqual(outputOf(asked[4]))

    const after = keepNewestScreenshot([...asked, ...shot('c', '18:55', 'C')])
    expect(outputOf(after.messages[6])).toEqual({
      type: 'content',
      value: [{ type: 'text', text: '[Screenshot 1 was shown again here]' }],
    })
  })

  it('sends one image to a model that takes images outside tool results', () => {
    const messages = [
      user,
      ...shot('a', '18:52', 'AAA'),
      ...shot('b', '18:53', 'BBB'),
      ...shot('c', '18:54', 'CCC'),
    ]
    const sent = normalizeMessagesForModel(
      keepNewestScreenshot(messages).messages,
      { supportsImages: true, supportsMediaInToolResults: false },
    )
    const images = sent.flatMap((message) =>
      message.role === 'user' && typeof message.content !== 'string'
        ? message.content.filter((part) => part.type === 'image')
        : [],
    )
    expect(images).toEqual([
      { type: 'image', image: 'CCC', mediaType: 'image/jpeg' },
    ])
  })
})

describe('Sumo: view_screenshot', () => {
  const kept = keepNewestScreenshot([
    user,
    ...shot('a', '18:52', 'AAA'),
    ...shot('b', '18:53', 'BBB'),
  ]).kept
  const viewTool = buildViewScreenshotTool(() => kept)[VIEW_SCREENSHOT_TOOL]
  const options = { toolCallId: 'v', messages: [] }

  it('returns a kept screenshot whole, by number', async () => {
    const output = await viewTool?.execute?.({ number: 1 }, options)
    expect(output).toEqual({
      number: 1,
      found: true,
      label: 'play2048.co 18:52',
    })
    expect(
      await viewTool?.toModelOutput?.({
        toolCallId: 'v',
        input: { number: 1 },
        output,
      }),
    ).toEqual({
      type: 'content',
      value: [
        { type: 'text', text: 'Screenshot 1 (play2048.co 18:52):' },
        image('AAA'),
      ],
    })
  })

  it('says when there is no such screenshot', async () => {
    const output = await viewTool?.execute?.({ number: 9 }, options)
    expect(
      await viewTool?.toModelOutput?.({
        toolCallId: 'v',
        input: { number: 9 },
        output,
      }),
    ).toEqual({
      type: 'text',
      value: 'There is no screenshot 9 in this chat (2 kept).',
    })
  })
})
