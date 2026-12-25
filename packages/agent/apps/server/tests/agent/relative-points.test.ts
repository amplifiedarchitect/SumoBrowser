/** A model that names its points from 0 to 1000 clicks where it means to (agent/relative-points.ts). */
import { describe, expect, it } from 'bun:test'
import { createMCPClient } from '@ai-sdk/mcp'
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import { registerBrowserTools, VIEW_META_KEY } from '@sumo/browser-mcp/register'
import { asSchema, jsonSchema, type ToolSet } from 'ai'
import {
  namesRelativePoints,
  withRelativePoints,
} from '../../src/agent/relative-points'

const VIEW = { width: 1535, height: 945 }

async function setUp(view: unknown = VIEW) {
  const calls: unknown[] = []
  const number = { type: 'number' as const, description: 'pixels' }
  const tools = {
    screenshot: {
      inputSchema: jsonSchema({ type: 'object' }),
      execute: async (input: { fullPage?: boolean }) => ({
        content: [],
        ...(!input.fullPage && { _meta: { [VIEW_META_KEY]: view } }),
      }),
    },
    act: {
      inputSchema: jsonSchema({
        type: 'object',
        properties: { kind: { type: 'string' }, x: number, y: number },
        additionalProperties: false,
      }),
      execute: async (input: unknown) => {
        calls.push(input)
        return 'ok'
      },
    },
  } as unknown as ToolSet
  const wrapped: ToolSet = await withRelativePoints(tools)
  const runs = wrapped as unknown as Record<
    string,
    { execute(input: unknown, options: unknown): unknown }
  >
  const call = (name: string, input: unknown) => runs[name]?.execute(input, {})
  return { calls, call, wrapped, tools }
}

describe('models that name points from 0 to 1000', () => {
  it('are the Qwen picture models, without 2.5', () => {
    for (const model of [
      'qwen4-35b-a3b',
      'qwen3.8-flash-next-q2_0',
      'Qwen/Qwen3-VL-8B-Instruct',
    ]) {
      expect(namesRelativePoints(model)).toBe(true)
    }
    for (const model of [
      'qwen2.5-vl-7b',
      'Qwen/Qwen2.5-VL-7B-Instruct',
      'claude-opus-5-6',
      'inkling-2-mini-sq-10',
      undefined,
    ]) {
      expect(namesRelativePoints(model)).toBe(false)
    }
  })

  it('click, type, hover and drag at the page pixels of the view they saw', async () => {
    const { calls, call } = await setUp()
    await call('screenshot', { page: 3 })
    await call('act', { page: 3, kind: 'click_at', x: 630, y: 832 })
    await call('act', { page: 3, kind: 'type_at', x: 0, y: 1000, text: 'hi' })
    await call('act', {
      page: 3,
      kind: 'drag_at',
      startX: 100,
      startY: 100,
      endX: 1000,
      endY: 500,
    })
    expect(calls).toEqual([
      { page: 3, kind: 'click_at', x: 967, y: 786 },
      { page: 3, kind: 'type_at', x: 0, y: 944, text: 'hi' },
      {
        page: 3,
        kind: 'drag_at',
        startX: 154,
        startY: 95,
        endX: 1534,
        endY: 473,
      },
    ])
  })

  it('leaves every other kind as it is', async () => {
    const { calls, call } = await setUp()
    const press = { page: 3, kind: 'press', key: 'Enter' }
    expect(await call('act', press)).toBe('ok')
    expect(calls).toEqual([press])
  })

  it('does not guess: no view of the page, or a point off the scale, is said back', async () => {
    const { calls, call } = await setUp()
    const click = { page: 3, kind: 'click_at', x: 500, y: 500 }
    expect(await call('act', click)).toMatchObject({ isError: true })
    await call('screenshot', { page: 4 })
    expect(await call('act', click)).toMatchObject({ isError: true })
    await call('screenshot', { page: 3 })
    expect(await call('act', { ...click, x: 1200 })).toMatchObject({
      isError: true,
    })
    expect(await call('act', click)).toBe('ok')
    await call('screenshot', { page: 3, fullPage: true })
    expect(await call('act', click)).toMatchObject({ isError: true })
    expect(calls).toHaveLength(1)
  })

  it('tells the model the scale in the tool itself and leaves the original tool alone', async () => {
    const { wrapped, tools } = await setUp()
    const properties = async (set: ToolSet) =>
      (await asSchema(set.act?.inputSchema).jsonSchema).properties
    expect(await properties(wrapped)).toMatchObject({
      x: { type: 'number', description: expect.stringContaining('1000') },
      y: { type: 'number', description: expect.stringContaining('1000') },
    })
    expect(await properties(tools)).toMatchObject({
      x: { description: 'pixels' },
    })
  })

  it('works over a real connection to the browser tools, as a chat makes it', async () => {
    const clicks: number[][] = []
    const viewport = {
      pageX: 0,
      pageY: 0,
      clientWidth: 1520,
      clientHeight: 945,
    }
    const png = Buffer.alloc(24)
    png.write('PNG', 1)
    png.writeUInt32BE(VIEW.width, 16)
    png.writeUInt32BE(VIEW.height, 20)
    const session = {
      pages: {
        getInfo: () => undefined,
        getSession: async () => ({
          session: {
            Page: {
              getLayoutMetrics: async () => ({
                layoutViewport: viewport,
                cssLayoutViewport: viewport,
              }),
            },
          },
        }),
      },
      screenshot: async () => ({
        data: png.toString('base64'),
        mimeType: 'image/png',
        annotations: [],
      }),
      input: () => ({
        clickAt: async (x: number, y: number) => {
          clicks.push([x, y])
        },
      }),
    } as unknown as BrowserSession
    const server = new McpServer({ name: 'sumo', version: '1' })
    registerBrowserTools(
      server,
      session,
      {},
      { includeStructuredContent: false },
    )
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await server.connect(serverSide)
    const client = await createMCPClient({ transport: clientSide as never })
    try {
      const tools = await withRelativePoints(
        (await client.tools()) as unknown as ToolSet,
      )
      const call = (name: string, input: unknown) =>
        (
          tools[name] as unknown as {
            execute(input: unknown, options: unknown): Promise<unknown>
          }
        ).execute(input, { toolCallId: 't', messages: [] })
      await call('screenshot', { page: 1 })
      const click = { page: 1, kind: 'click_at', x: 630, y: 832, diff: 'none' }
      expect(await call('act', click)).toMatchObject({
        content: [{ type: 'text', text: 'ok (click_at)' }],
      })
      expect(clicks).toEqual([[967, 786]])
    } finally {
      await client.close()
    }
  })
})
