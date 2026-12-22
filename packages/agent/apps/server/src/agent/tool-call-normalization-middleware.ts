/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
} from '@ai-sdk/provider'
import { logger } from '../lib/logger'
import {
  type NormalizedToolCall,
  normalizeAssistantText,
} from './tool-call-normalizer'

/**
 * Sumo: rescues TEXT-format tool calls from local models.
 *
 * llama-server without `--jinja` (some model managers' default) returns a
 * model's tool calls as text (`<tool_call>{...}`, bare JSON, XML or
 * `name(arg=val)`) instead of native `tool_calls`. The ToolLoopAgent then sees
 * no tool call, ends after one step, and the raw markup leaks into the chat.
 * This runs {@link normalizeAssistantText} over the turn's text and emits real
 * `tool-call` parts with finishReason `tool-calls`, so the loop continues.
 *
 * A response that already carries native tool calls passes through untouched.
 * The stream buffers the turn's text before emitting it so partial markup never
 * reaches the UI; acceptable for a fast local model.
 */
export function createToolCallNormalizationMiddleware(): LanguageModelV4Middleware {
  return {
    specificationVersion: 'v4',

    wrapGenerate: async ({ doGenerate, params }) => {
      const result = await doGenerate()
      const hasNativeToolCall = result.content.some(
        (c) => c.type === 'tool-call',
      )
      if (hasNativeToolCall) return result

      const text = result.content
        .filter(
          (c): c is Extract<LanguageModelV4Content, { type: 'text' }> =>
            c.type === 'text',
        )
        .map((c) => c.text)
        .join('')
      if (!text) return result

      const toolNames = extractToolNames(params)
      const {
        content: cleaned,
        toolCalls,
        changes,
      } = normalizeAssistantText(text, toolNames)
      if (toolCalls.length === 0) {
        // No tool calls — keep the response but use the think-stripped text.
        if (changes.length === 0) return result
        return {
          ...result,
          content: rebuildContent(result.content, cleaned, []),
        }
      }

      logger.info('Normalized text-format tool calls (generate)', {
        toolCalls: toolCalls.map((t) => t.name),
        changes,
      })
      return {
        ...result,
        content: rebuildContent(result.content, cleaned, toolCalls),
        finishReason: { ...result.finishReason, unified: 'tool-calls' },
      }
    },

    wrapStream: async ({ doStream, params }) => {
      const { stream, ...rest } = await doStream()
      const toolNames = extractToolNames(params)

      let textBuffer = ''
      let firstTextId: string | undefined
      let sawNativeToolCall = false
      let finishPart:
        | Extract<LanguageModelV4StreamPart, { type: 'finish' }>
        | undefined

      const transformed = stream.pipeThrough(
        new TransformStream<
          LanguageModelV4StreamPart,
          LanguageModelV4StreamPart
        >({
          transform(part, controller) {
            switch (part.type) {
              case 'text-start':
                if (firstTextId === undefined) firstTextId = part.id
                return // buffer; emit at flush
              case 'text-delta':
                textBuffer += part.delta
                return
              case 'text-end':
                return // emit at flush
              case 'tool-call':
              case 'tool-input-start':
                sawNativeToolCall = true
                controller.enqueue(part)
                return
              case 'finish':
                finishPart = part
                return // hold until flush
              default:
                controller.enqueue(part)
            }
          },
          flush(controller) {
            const textId = firstTextId ?? 'sumo-text-0'

            if (sawNativeToolCall) {
              // Native tool calls already passed through — just replay the text.
              if (textBuffer) {
                controller.enqueue({ type: 'text-start', id: textId })
                controller.enqueue({
                  type: 'text-delta',
                  id: textId,
                  delta: textBuffer,
                })
                controller.enqueue({ type: 'text-end', id: textId })
              }
              if (finishPart) controller.enqueue(finishPart)
              return
            }

            const {
              content: cleaned,
              toolCalls,
              changes,
            } = normalizeAssistantText(textBuffer, toolNames)

            if (cleaned) {
              controller.enqueue({ type: 'text-start', id: textId })
              controller.enqueue({
                type: 'text-delta',
                id: textId,
                delta: cleaned,
              })
              controller.enqueue({ type: 'text-end', id: textId })
            }

            for (const tc of toolCalls) {
              controller.enqueue({
                type: 'tool-call',
                toolCallId: tc.id,
                toolName: tc.name,
                input: JSON.stringify(tc.arguments),
              })
            }

            if (toolCalls.length > 0) {
              logger.info('Normalized text-format tool calls (stream)', {
                toolCalls: toolCalls.map((t) => t.name),
                changes,
              })
              // Flip the unified finish reason so the ToolLoopAgent continues
              // the loop instead of treating the turn as a final text answer.
              const base = finishPart ?? {
                type: 'finish' as const,
                finishReason: { unified: 'stop' as const, raw: undefined },
                usage: emptyUsage(),
              }
              controller.enqueue({
                ...base,
                finishReason: { ...base.finishReason, unified: 'tool-calls' },
              })
            } else if (finishPart) {
              controller.enqueue(finishPart)
            }
          },
        }),
      )

      return { stream: transformed, ...rest }
    },
  }
}

/** A zero-filled usage object (only used for the rare synthetic-finish fallback). */
function emptyUsage(): LanguageModelV4Usage {
  return {
    inputTokens: {
      total: undefined,
      noCache: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: { total: undefined, text: undefined, reasoning: undefined },
  }
}

/** Pull the tool names from the call params so we can validate text extraction. */
function extractToolNames(params: LanguageModelV4CallOptions): string[] {
  const tools = params.tools
  if (!tools) return []
  const names: string[] = []
  for (const t of tools) {
    if (t.type === 'function' && typeof t.name === 'string') names.push(t.name)
  }
  return names
}

/**
 * Rebuild a generate-result content array: replace the text content with the
 * cleaned text (dropping it if empty) and append synthesized tool-call parts,
 * preserving any non-text content (reasoning, files, sources) in place.
 */
function rebuildContent(
  original: Array<LanguageModelV4Content>,
  cleanedText: string,
  toolCalls: NormalizedToolCall[],
): Array<LanguageModelV4Content> {
  const out: Array<LanguageModelV4Content> = []
  let textWritten = false
  for (const c of original) {
    if (c.type === 'text') {
      if (!textWritten && cleanedText) {
        out.push({ type: 'text', text: cleanedText })
        textWritten = true
      }
      // drop other/duplicate text parts (cleaned text already merged)
      continue
    }
    out.push(c)
  }
  for (const tc of toolCalls) {
    out.push({
      type: 'tool-call',
      toolCallId: tc.id,
      toolName: tc.name,
      input: JSON.stringify(tc.arguments),
    })
  }
  return out
}
