/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider'
import { clampMaxSteps } from '../../src/agent/ai-sdk-agent'
import { createToolCallNormalizationMiddleware } from '../../src/agent/tool-call-normalization-middleware'

const middleware = createToolCallNormalizationMiddleware()
const model = {} as LanguageModelV4

const params = {
  prompt: [],
  tools: [
    {
      type: 'function',
      name: 'navigate_page',
      inputSchema: { type: 'object' },
    },
  ],
} as unknown as LanguageModelV4CallOptions

const usage = {
  inputTokens: {
    total: 1,
    noCache: 1,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}

const stopFinish: LanguageModelV4StreamPart = {
  type: 'finish',
  usage,
  finishReason: { unified: 'stop', raw: 'stop' },
}

function streamOf(parts: LanguageModelV4StreamPart[]) {
  return new ReadableStream<LanguageModelV4StreamPart>({
    start(controller) {
      for (const part of parts) controller.enqueue(part)
      controller.close()
    },
  })
}

async function runStream(parts: LanguageModelV4StreamPart[]) {
  const wrapStream = middleware.wrapStream
  if (!wrapStream) throw new Error('wrapStream missing')
  const { stream } = await wrapStream({
    doStream: async () => ({ stream: streamOf(parts) }),
    doGenerate: async () => {
      throw new Error('unused')
    },
    params,
    model,
  })
  const out: LanguageModelV4StreamPart[] = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return out
    out.push(value)
  }
}

describe('tool-call normalization middleware (stream)', () => {
  it('turns a text <tool_call> into a native tool call and continues the loop', async () => {
    const out = await runStream([
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: 'Opening.<tool_call>{"name":' },
      {
        type: 'text-delta',
        id: 't1',
        delta:
          '"navigate_page","arguments":{"url":"https://a.test"}}</tool_call>',
      },
      { type: 'text-end', id: 't1' },
      stopFinish,
    ])
    const text = out
      .filter((p) => p.type === 'text-delta')
      .map((p) => (p.type === 'text-delta' ? p.delta : ''))
      .join('')
    expect(text).toBe('Opening.')
    const call = out.find((p) => p.type === 'tool-call')
    expect(call).toMatchObject({
      type: 'tool-call',
      toolName: 'navigate_page',
      input: JSON.stringify({ url: 'https://a.test' }),
    })
    const finish = out.at(-1)
    expect(finish?.type === 'finish' && finish.finishReason.unified).toBe(
      'tool-calls',
    )
  })

  it('passes native tool calls through and keeps the finish reason', async () => {
    const out = await runStream([
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: 'Working.' },
      { type: 'text-end', id: 't1' },
      {
        type: 'tool-call',
        toolCallId: 'c1',
        toolName: 'navigate_page',
        input: '{}',
      },
      { ...stopFinish, finishReason: { unified: 'tool-calls', raw: 'x' } },
    ])
    expect(out.filter((p) => p.type === 'tool-call')).toHaveLength(1)
    expect(out.at(-1)).toMatchObject({
      type: 'finish',
      finishReason: { unified: 'tool-calls' },
    })
  })

  it('emits plain text unchanged when there is no tool call', async () => {
    const out = await runStream([
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: 'All done.' },
      { type: 'text-end', id: 't1' },
      stopFinish,
    ])
    expect(out.map((p) => p.type)).toEqual([
      'text-start',
      'text-delta',
      'text-end',
      'finish',
    ])
    expect(out.at(-1)).toEqual(stopFinish)
  })
})

describe('tool-call normalization middleware (generate)', () => {
  it('rebuilds content with a native tool call', async () => {
    const wrapGenerate = middleware.wrapGenerate
    if (!wrapGenerate) throw new Error('wrapGenerate missing')
    const raw = {
      content: [
        {
          type: 'text',
          text: '<think>x</think>{"name":"navigate_page","arguments":{"url":"https://b.test"}}',
        },
      ],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage,
      warnings: [],
    } as unknown as LanguageModelV4GenerateResult
    const result = await wrapGenerate({
      doGenerate: async () => raw,
      doStream: async () => {
        throw new Error('unused')
      },
      params,
      model,
    })
    expect(result.content).toEqual([
      expect.objectContaining({
        type: 'tool-call',
        toolName: 'navigate_page',
        input: JSON.stringify({ url: 'https://b.test' }),
      }),
    ])
    expect(result.finishReason.unified).toBe('tool-calls')
  })
})

describe('clampMaxSteps', () => {
  it('defaults to MAX_TURNS and clamps to [1, MAX_TURNS]', () => {
    expect(clampMaxSteps(undefined)).toBe(100)
    expect(clampMaxSteps(Number.NaN)).toBe(100)
    expect(clampMaxSteps(0)).toBe(1)
    expect(clampMaxSteps(12.9)).toBe(12)
    expect(clampMaxSteps(5000)).toBe(100)
  })
})
