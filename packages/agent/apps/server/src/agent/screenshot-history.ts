/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: only the newest page screenshot goes to the model. Resending every
 * screenshot of the chat at every step (base64, ~100 in a long run) makes
 * each step slower than the last.
 *
 * Every screenshot stays whole in the chat's history for the life of the
 * chat; only the copy sent to the model changes. Older shots become a fixed
 * one-line marker ("Screenshot 3, play2048.co 18:52, kept"): the same text at
 * every step, so the model server's prompt cache holds. The model gets a kept
 * shot back by its number (view_screenshot) when the user asks about it.
 */

import { type ModelMessage, type ToolResultPart, type ToolSet, tool } from 'ai'
import { z } from 'zod'

type ToolResultOutput = ToolResultPart['output']
type ContentOutput = Extract<ToolResultOutput, { type: 'content' }>
type ContentPart = ContentOutput['value'][number]

/** The tool that returns a kept screenshot by its number. */
export const VIEW_SCREENSHOT_TOOL = 'view_screenshot'

/** The screenshot tool's first text line: "Screenshot of <site>, <HH:MM>". */
const LABEL = /^Screenshot of (.+), (\d{1,2}:\d{2})$/

export interface KeptScreenshot {
  number: number
  /** "play2048.co 18:52", when the screenshot tool said it. */
  label?: string
  /** The image parts, whole. */
  images: ContentPart[]
}

function isImagePart(part: ContentPart): boolean {
  switch (part.type) {
    case 'file':
    case 'image-data':
    case 'file-data':
      return part.mediaType.startsWith('image/')
    case 'image-url':
    case 'image-file-id':
      return true
    default:
      return false
  }
}

function textsOf(output: ToolResultOutput): string[] {
  if (output.type === 'text') return [output.value]
  if (output.type !== 'content') return []
  return output.value.flatMap((part) =>
    part.type === 'text' ? [part.text] : [],
  )
}

function linesOf(output: ToolResultOutput): string[] {
  return textsOf(output).flatMap((text) =>
    text.split('\n').map((l) => l.trim()),
  )
}

function labelOf(output: ToolResultOutput): string | undefined {
  for (const line of linesOf(output)) {
    const match = line.match(LABEL)
    if (match) return `${match[1]} ${match[2]}`
  }
  return undefined
}

/** The marker an older screenshot becomes: the same text at every step. */
export function screenshotMarker(shot: {
  number: number
  label?: string
}): string {
  const where = shot.label ? `, ${shot.label}` : ''
  return `[Screenshot ${shot.number}${where}, kept: not shown again]`
}

/** The marker an earlier view_screenshot result becomes. */
function reviewMarker(number: number | undefined): string {
  return number === undefined
    ? '[A kept screenshot was shown again here]'
    : `[Screenshot ${number} was shown again here]`
}

/** A marker an earlier step put in place: "[Screenshot 3, ..., kept: not shown again]". */
const MARKER = /^\[Screenshot (\d+)(?:, .+)?, kept: not shown again\]$/

/** The text a model-message normalizer leaves where an image was. */
const IMAGE_PLACEHOLDER = '[Image]'

/** The user message a normalizer adds after a tool message to carry its images. */
function isMediaMessage(message: ModelMessage | undefined): boolean {
  if (message?.role !== 'user' || typeof message.content === 'string') {
    return false
  }
  const first = message.content[0]
  return (
    first?.type === 'text' &&
    /^Attached .+ from tool result:$/.test(first.text.trim())
  )
}

function isUserImage(part: unknown): boolean {
  const p = part as { type?: string; mediaType?: string }
  return (
    p.type === 'image' ||
    (p.type === 'file' && (p.mediaType ?? '').startsWith('image/'))
  )
}

interface Occurrence {
  messageIndex: number
  partIndex: number
  /** A page screenshot's number; unset for a view_screenshot result. */
  number?: number
  /** For a view_screenshot result: the number it showed again. */
  shown?: number
  /** Its images sit in the media message after its tool message (by index). */
  media?: { messageIndex: number; imageIndexes: number[] }
  /** Already a marker from an earlier step: nothing to replace. */
  marker?: boolean
}

/** The images of a tool message's media message, handed out in order. */
interface MediaCursor {
  messageIndex: number
  parts: unknown[]
  indexes: number[]
  next: number
}

function mediaCursor(
  messages: ModelMessage[],
  messageIndex: number,
): MediaCursor | undefined {
  const message = messages[messageIndex]
  if (!isMediaMessage(message)) return undefined
  const parts = message.content as unknown[]
  return {
    messageIndex,
    parts,
    indexes: parts.flatMap((part, i) => (isUserImage(part) ? [i] : [])),
    next: 0,
  }
}

/** The number a view_screenshot result showed ("Screenshot 3 (...):"). */
function shownNumber(lines: string[]): number | undefined {
  const match = lines[0]?.match(/^Screenshot (\d+)/)
  return match ? Number(match[1]) : undefined
}

function markerNumber(lines: string[]): number | undefined {
  for (const line of lines) {
    const match = line.match(MARKER)
    if (match) return Number(match[1])
  }
  return undefined
}

/** A result's images: in its own output, or moved into the media message. */
function imagesOf(
  output: ToolResultOutput,
  lines: string[],
  cursor: MediaCursor | undefined,
): { images: ContentPart[]; media?: Occurrence['media'] } {
  if (output.type === 'content') {
    const images = output.value.filter(isImagePart)
    if (images.length > 0) return { images }
  }
  if (!cursor || !lines.includes(IMAGE_PLACEHOLDER)) return { images: [] }
  const placeholders = lines.filter((l) => l === IMAGE_PLACEHOLDER).length
  const imageIndexes = cursor.indexes.slice(
    cursor.next,
    cursor.next + placeholders,
  )
  cursor.next += placeholders
  if (imageIndexes.length === 0) return { images: [] }
  return {
    images: imageIndexes.map((i) => toContentPart(cursor.parts[i])),
    media: { messageIndex: cursor.messageIndex, imageIndexes },
  }
}

/**
 * The screenshots of a chat, in order, in each form one can take in the
 * messages of a step: whole in its tool result; with its image moved into
 * the user message that follows (a model that takes no media in tool
 * results); or a marker an earlier step left. The agent loop hands each step
 * the messages the step before sent, so all three meet.
 */
function findScreenshots(
  messages: ModelMessage[],
  store: Map<number, KeptScreenshot>,
): { occurrences: Occurrence[]; lastToolMessage: number } {
  const occurrences: Occurrence[] = []
  let lastToolMessage = -1
  let count = 0

  messages.forEach((message, messageIndex) => {
    if (message.role !== 'tool') return
    lastToolMessage = messageIndex
    const cursor = mediaCursor(messages, messageIndex + 1)
    message.content.forEach((part, partIndex) => {
      if (part.type !== 'tool-result') return
      const isView = part.toolName === VIEW_SCREENSHOT_TOOL
      const lines = linesOf(part.output)
      const marked = isView ? undefined : markerNumber(lines)
      if (marked !== undefined) {
        count = Math.max(count, marked)
        occurrences.push({
          messageIndex,
          partIndex,
          number: marked,
          marker: true,
        })
        return
      }
      const { images, media } = imagesOf(part.output, lines, cursor)
      if (images.length === 0) return
      const where = { messageIndex, partIndex, ...(media ? { media } : {}) }
      if (isView) {
        const shown = shownNumber(lines)
        occurrences.push({
          ...where,
          ...(shown === undefined ? {} : { shown }),
        })
        return
      }
      count++
      const label = labelOf(part.output)
      store.set(count, { number: count, ...(label ? { label } : {}), images })
      occurrences.push({ ...where, number: count })
    })
  })
  return { occurrences, lastToolMessage }
}

/** A user image part as a tool-result content part (for view_screenshot). */
function toContentPart(part: unknown): ContentPart {
  const p = part as {
    type: string
    image?: unknown
    data?: unknown
    mediaType?: string
  }
  const data = p.type === 'image' ? p.image : p.data
  return {
    type: 'file',
    mediaType: p.mediaType ?? 'image/png',
    data: { type: 'data', data: data as string },
  } as ContentPart
}

/**
 * The messages for this step with every page screenshot but the newest
 * turned into its marker, and every kept screenshot by number (for
 * view_screenshot). A view_screenshot result keeps its image only in the
 * newest tool message (the step just taken). Messages are not mutated.
 * `store` keeps each screenshot's image for the life of the chat session: a
 * marker carries no image, and the loop passes markers on to later steps.
 */
export function keepNewestScreenshot(
  messages: ModelMessage[],
  store: Map<number, KeptScreenshot> = new Map(),
): {
  messages: ModelMessage[]
  kept: Map<number, KeptScreenshot>
} {
  const { occurrences, lastToolMessage } = findScreenshots(messages, store)
  const newest = Math.max(
    0,
    ...occurrences.flatMap((o) => (o.number === undefined ? [] : [o.number])),
  )

  const replace = new Map<string, string>()
  const dropImages = new Map<number, Set<number>>()
  for (const occurrence of occurrences) {
    if (occurrence.marker) continue
    let marker: string | undefined
    if (occurrence.number === undefined) {
      if (occurrence.messageIndex !== lastToolMessage || occurrence.media) {
        marker = reviewMarker(occurrence.shown)
      }
    } else if (occurrence.number !== newest) {
      const shot = store.get(occurrence.number)
      if (shot) marker = screenshotMarker(shot)
    }
    if (!marker) continue
    replace.set(`${occurrence.messageIndex}:${occurrence.partIndex}`, marker)
    if (occurrence.media) {
      const set = dropImages.get(occurrence.media.messageIndex) ?? new Set()
      for (const i of occurrence.media.imageIndexes) set.add(i)
      dropImages.set(occurrence.media.messageIndex, set)
    }
  }
  if (replace.size === 0) return { messages, kept: store }

  const result: ModelMessage[] = []
  messages.forEach((message, messageIndex) => {
    const drop = dropImages.get(messageIndex)
    if (
      drop &&
      message.role === 'user' &&
      typeof message.content !== 'string'
    ) {
      const content = message.content.filter((_, i) => !drop.has(i))
      // Only the label is left: the images all became markers.
      if (!content.some(isUserImage)) return
      result.push({ ...message, content })
      return
    }
    if (message.role !== 'tool') {
      result.push(message)
      return
    }
    let changed = false
    const content = message.content.map((part, partIndex) => {
      const marker = replace.get(`${messageIndex}:${partIndex}`)
      if (!marker || part.type !== 'tool-result') return part
      changed = true
      return {
        ...part,
        output: {
          type: 'content' as const,
          value: [{ type: 'text' as const, text: marker }],
        },
      }
    })
    result.push(changed ? { ...message, content } : message)
  })
  return { messages: result, kept: store }
}

/**
 * view_screenshot: a kept screenshot of this chat again, by its number. The
 * prompt allows it only when the user asks about an earlier screenshot.
 */
export function buildViewScreenshotTool(
  keptNow: () => ReadonlyMap<number, KeptScreenshot>,
): ToolSet {
  return {
    [VIEW_SCREENSHOT_TOOL]: tool({
      description:
        'Show a kept screenshot of this chat again, by its number (the markers read "[Screenshot N, ...]"). Only when the user asks about an earlier screenshot; for the page as it is now, take a new screenshot.',
      inputSchema: z.object({
        number: z.number().int().positive().describe('The screenshot number'),
      }),
      execute: async ({ number }) => {
        const shot = keptNow().get(number)
        return shot
          ? { number, found: true as const, label: shot.label }
          : { number, found: false as const, count: keptNow().size }
      },
      toModelOutput: ({ output }) => {
        const { number, found, count } = output as {
          number: number
          found: boolean
          count?: number
        }
        if (!found) {
          return {
            type: 'text',
            value: `There is no screenshot ${number} in this chat (${count ?? 0} kept).`,
          }
        }
        const shot = keptNow().get(number)
        // A replay of an earlier turn, before this step's list is built.
        if (!shot) return { type: 'text', value: reviewMarker(number) }
        const where = shot.label ? ` (${shot.label})` : ''
        return {
          type: 'content',
          value: [
            { type: 'text', text: `Screenshot ${number}${where}:` },
            ...shot.images,
          ],
        }
      },
    }),
  }
}
