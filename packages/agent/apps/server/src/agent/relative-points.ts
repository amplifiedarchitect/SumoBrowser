/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: some models name a point in a picture on a scale from 0 to 1000,
 * whatever the picture's size and whatever they are told. Read as pixels, their
 * clicks land far left of the target on a wide screen. For them `act` takes x
 * and y on that scale, and this file turns them into the page's pixels before
 * the call goes on, so the consent check and the page see the true point.
 */

import { VIEW_META_KEY } from '@sumo/browser-mcp/register'
import { asSchema, jsonSchema, type ToolSet } from 'ai'
import { refusedResult } from './tool-policy'

/** Qwen's picture models, except 2.5, which was trained on pixels. */
const QWEN = /qwen/i
const PIXEL_QWEN = /qwen[-_]?2[._-]?5/i

const SCALE = 1000
const ACROSS = ['x', 'startX', 'endX'] as const
const DOWN = ['y', 'startY', 'endY'] as const
const POINT_KINDS = new Set(['click_at', 'type_at', 'hover_at', 'drag_at'])

interface View {
  width: number
  height: number
}

export function namesRelativePoints(model: string | undefined): boolean {
  return model !== undefined && QWEN.test(model) && !PIXEL_QWEN.test(model)
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function viewOf(result: unknown): View | undefined {
  const view = record(record(record(result)?._meta)?.[VIEW_META_KEY])
  return typeof view?.width === 'number' && typeof view.height === 'number'
    ? { width: view.width, height: view.height }
    : undefined
}

/** The act call with its points in the page's pixels, or why it cannot run. */
function toPixels(
  input: Record<string, unknown>,
  view: View | undefined,
): { input: Record<string, unknown> } | { refusal: string } {
  if (!view) {
    return {
      refusal: `Take a screenshot of page ${input.page} first, then give the point you see in it.`,
    }
  }
  const converted = { ...input }
  for (const [names, length] of [
    [ACROSS, view.width],
    [DOWN, view.height],
  ] as const) {
    for (const name of names) {
      const value = input[name]
      if (typeof value !== 'number') continue
      if (value < 0 || value > SCALE) {
        return {
          refusal: `${name}=${value} is outside the picture: x goes from 0 (left edge) to ${SCALE} (right edge), y from 0 (top) to ${SCALE} (bottom). Take a screenshot and give the point again.`,
        }
      }
      converted[name] = Math.min(
        length - 1,
        Math.round((value / SCALE) * length),
      )
    }
  }
  return { input: converted }
}

async function withScaleInSchema(
  inputSchema: Parameters<typeof asSchema>[0],
): Promise<ReturnType<typeof asSchema>> {
  const schema = asSchema(inputSchema)
  const json = structuredClone(await schema.jsonSchema)
  const describe = (names: readonly string[], text: string) => {
    for (const name of names) {
      const property = json.properties?.[name]
      if (typeof property === 'object') property.description = text
    }
  }
  describe(
    ACROSS,
    `For *_at kinds: how far across the newest screenshot, from 0 (left edge) to ${SCALE} (right edge).`,
  )
  describe(
    DOWN,
    `For *_at kinds: how far down the newest screenshot, from 0 (top) to ${SCALE} (bottom).`,
  )
  return jsonSchema(json, { validate: schema.validate })
}

/** The browser tools for a model that names its points from 0 to 1000. */
export async function withRelativePoints<T extends ToolSet>(
  tools: T,
): Promise<T> {
  const { act, screenshot } = tools as ToolSet
  if (!act?.execute || !screenshot?.execute) return tools
  const runAct = act.execute as (i: unknown, o: unknown) => unknown
  const runScreenshot = screenshot.execute as typeof runAct
  const views = new Map<unknown, View>()
  return {
    ...tools,
    screenshot: {
      ...screenshot,
      execute: async (input: unknown, options: unknown) => {
        const result = await runScreenshot(input, options)
        const page = record(input)?.page
        const view = viewOf(result)
        if (view) views.set(page, view)
        // A picture of the whole page: its points are not the view's.
        else views.delete(page)
        return result
      },
    },
    act: {
      ...act,
      inputSchema: await withScaleInSchema(act.inputSchema),
      execute: async (input: unknown, options: unknown) => {
        const args = record(input)
        if (!args || !POINT_KINDS.has(String(args.kind))) {
          return runAct(input, options)
        }
        const step = toPixels(args, views.get(args.page))
        return 'refusal' in step
          ? refusedResult(step.refusal)
          : runAct(step.input, options)
      },
    },
  } as T
}
