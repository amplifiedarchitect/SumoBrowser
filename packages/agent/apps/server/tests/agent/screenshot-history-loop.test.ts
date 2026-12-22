/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The agent loop hands each step the messages the step before sent, so the
 * screenshot filter meets its own markers and, for a model that takes no
 * media in tool results, images already moved into user messages. These run
 * the real loop (generateText + prepareStep) and read what the model gets.
 */

import { describe, expect, it } from 'bun:test'
import { dynamicTool, generateText, stepCountIs } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { z } from 'zod'
import { normalizeMessagesForModel } from '../../src/agent/message-normalization'
import {
  buildViewScreenshotTool,
  type KeptScreenshot,
  keepNewestScreenshot,
} from '../../src/agent/screenshot-history'

// biome-ignore lint/suspicious/noExplicitAny: the mock model's prompt
type Prompt = any[]

const SHOTS = 5

function screenshotTool() {
  let n = 0
  return dynamicTool({
    description: 'screenshot',
    inputSchema: z.object({}),
    execute: async () => {
      n++
      return {
        content: [
          { type: 'text', text: `Screenshot of play2048.co, 21:3${n}` },
          { type: 'image', data: `IMG${n}`, mimeType: 'image/png' },
        ],
      }
    },
    // What @ai-sdk/mcp does with an MCP image result.
    toModelOutput: ({ output }) => ({
      type: 'content',
      value: (
        output as {
          content: Array<{ type: string; text?: string; data?: string }>
        }
      ).content.map((p) =>
        p.type === 'text'
          ? { type: 'text' as const, text: p.text as string }
          : {
              type: 'file' as const,
              mediaType: 'image/png',
              data: { type: 'data' as const, data: p.data as string },
            },
      ),
    }),
  })
}

async function run(supportsMediaInToolResults: boolean, viewAt?: number) {
  const prompts: Prompt[] = []
  const kept = new Map<number, KeptScreenshot>()
  let call = 0
  const model = new MockLanguageModelV3({
    doGenerate: async (options) => {
      prompts.push(options.prompt as Prompt)
      call++
      const toolName = call === viewAt ? 'view_screenshot' : 'screenshot'
      const input = call === viewAt ? '{"number":2}' : '{}'
      const more = call <= SHOTS + (viewAt ? 1 : 0)
      return {
        content: more
          ? [{ type: 'tool-call', toolCallId: `c${call}`, toolName, input }]
          : [{ type: 'text', text: 'done' }],
        finishReason: { unified: more ? 'tool-calls' : 'stop', raw: undefined },
        usage: {
          inputTokens: {
            total: 1,
            noCache: 1,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: { total: 1, reasoning: undefined },
        },
        warnings: [],
      } as never
    },
  })
  await generateText({
    model,
    tools: {
      screenshot: screenshotTool(),
      ...buildViewScreenshotTool(() => kept),
    },
    stopWhen: stepCountIs(20),
    prompt: 'play',
    prepareStep: async ({ messages }) => ({
      messages: normalizeMessagesForModel(
        keepNewestScreenshot(messages, kept).messages,
        { supportsImages: true, supportsMediaInToolResults },
      ),
    }),
  })
  return { prompts, kept }
}

function images(prompt: Prompt): string[] {
  return [...JSON.stringify(prompt).matchAll(/"(IMG\d+)"/g)].map((m) => m[1])
}

function markers(prompt: Prompt): string[] {
  return [
    ...JSON.stringify(prompt).matchAll(/\[Screenshot (\d+), [^\]]*kept/g),
  ].map((m) => m[1])
}

for (const media of [false, true]) {
  describe(`the agent loop, media in tool results: ${media}`, () => {
    it('sends only the newest screenshot at every step', async () => {
      const { prompts } = await run(media)
      expect(prompts.map(images)).toEqual([
        [],
        ['IMG1'],
        ['IMG2'],
        ['IMG3'],
        ['IMG4'],
        ['IMG5'],
      ])
    })

    it('numbers the older ones the same at every step', async () => {
      const { prompts, kept } = await run(media)
      expect(markers(prompts[5])).toEqual(['1', '2', '3', '4'])
      expect(markers(prompts[3])).toEqual(['1', '2'])
      expect(kept.get(2)?.label).toBe('play2048.co 21:32')
      expect(JSON.stringify(kept.get(2)?.images)).toContain('IMG2')
    })

    it('shows a kept screenshot again once, by its number', async () => {
      const { prompts } = await run(media, 4)
      // Step 5 follows view_screenshot 2: it sees IMG3 (the newest) and IMG2.
      expect(images(prompts[4]).sort()).toEqual(['IMG2', 'IMG3'])
      // After that, only the newest again.
      expect(images(prompts[5])).toEqual(['IMG4'])
    })
  })
}
