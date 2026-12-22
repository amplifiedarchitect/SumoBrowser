/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { createOpenAI } from '@ai-sdk/openai'
import { generateText, stepCountIs, streamText, tool } from 'ai'
import { z } from 'zod'
import { createChatGptFetch } from '../../../../src/lib/clients/oauth/chatgpt-fetch'

const realFetch = globalThis.fetch

type Body = {
  stream: boolean
  store: boolean
  temperature?: number
  max_output_tokens?: number
  input: Record<string, unknown>[]
  tools?: { type: string; name: string; tools: { name: string }[] }[]
}

describe('createChatGptFetch', () => {
  const sent: { url: string; headers: Headers; body: Body }[] = []

  afterEach(() => {
    globalThis.fetch = realFetch
    sent.length = 0
  })

  function answer(...turns: Record<string, unknown>[][]) {
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const output = turns[sent.length]
      sent.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      })
      return new Response(events(output), {
        headers: { 'content-type': 'text/event-stream' },
      })
    }) as typeof fetch
  }

  const model = () =>
    createOpenAI({
      apiKey: 'plan-token',
      fetch: createChatGptFetch() as typeof fetch,
    }).responses('gpt-5.5')

  it('gives a whole answer to a caller that did not ask for a stream', async () => {
    answer([text('Hello')])
    const result = await generateText({
      model: model(),
      system: 'Be brief.',
      prompt: 'Hi',
      temperature: 0.2,
      maxOutputTokens: 50,
    })

    expect(result.text).toBe('Hello')
    const { url, headers, body } = sent[0]
    expect(url).toBe('https://api.openai.com/v1/responses')
    expect(headers.get('authorization')).toBe('Bearer plan-token')
    expect(headers.has('originator')).toBe(false)
    expect(body).toMatchObject({ stream: true, store: false })
    expect(body).not.toHaveProperty('temperature')
    expect(body).not.toHaveProperty('max_output_tokens')
    expect(body.input.map((item) => item.role)).toEqual(['developer', 'user'])
  })

  it('sends the tools in one namespace, and their calls back the same way', async () => {
    answer(
      [
        {
          type: 'function_call',
          id: 'fc_1',
          call_id: 'call_1',
          name: 'open_page',
          namespace: 'sumo',
          arguments: '{"url":"https://example.com"}',
          status: 'completed',
        },
      ],
      [text('Opened')],
    )
    const opened: string[] = []
    const result = streamText({
      model: model(),
      prompt: 'Open example.com',
      stopWhen: stepCountIs(3),
      tools: {
        open_page: tool({
          inputSchema: z.object({ url: z.string() }),
          execute: async ({ url }) => {
            opened.push(url)
            return 'ok'
          },
        }),
      },
    })

    expect(await result.text).toBe('Opened')
    expect(opened).toEqual(['https://example.com'])
    expect(sent[0].body.tools).toEqual([
      expect.objectContaining({
        type: 'namespace',
        name: 'sumo',
        tools: [expect.objectContaining({ name: 'open_page' })],
      }),
    ])
    const replayed = sent[1].body.input
    expect(replayed.some((item) => 'id' in item)).toBe(false)
    expect(replayed.find((i) => i.type === 'function_call')).toMatchObject({
      name: 'open_page',
      namespace: 'sumo',
      call_id: 'call_1',
    })
    expect(replayed.at(-1)).toMatchObject({
      type: 'function_call_output',
      call_id: 'call_1',
    })
  })
})

function text(value: string) {
  return {
    type: 'message',
    id: 'msg_1',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text: value, annotations: [] }],
  }
}

/** The events OpenAI streams for an answer made of `output`. */
function events(output: Record<string, unknown>[]): string {
  const response = {
    id: 'resp_1',
    object: 'response',
    created_at: 1,
    model: 'gpt-5.5',
    status: 'completed',
    output,
    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
  }
  const list: Record<string, unknown>[] = [
    { type: 'response.created', response: { ...response, output: [] } },
  ]
  output.forEach((item, output_index) => {
    list.push({ type: 'response.output_item.added', output_index, item })
    if (item.type === 'message') {
      const [part] = item.content as { text: string }[]
      list.push({
        type: 'response.output_text.delta',
        item_id: item.id,
        output_index,
        content_index: 0,
        delta: part.text,
      })
    }
    list.push({ type: 'response.output_item.done', output_index, item })
  })
  list.push({ type: 'response.completed', response })
  return list
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join('')
}
