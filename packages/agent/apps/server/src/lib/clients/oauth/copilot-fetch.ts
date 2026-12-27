/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Custom fetch wrapper for GitHub Copilot API requests.
 * Injects required Copilot headers and resizes images following
 * VS Code's algorithm (max 2048px longest side, 768px shortest side).
 * Waits out a short rate limit, so a task goes on instead of ending.
 */

import { Jimp } from 'jimp'
import { logger } from '../../logger'

const MAX_LONG_SIDE = 2048
const MAX_SHORT_SIDE = 768

/** GitHub counts requests by the minute: these waits outlast one. */
const LIMIT_WAITS_MS = [5_000, 10_000, 20_000, 30_000]
const LONGEST_WAIT_MS = 90_000

export function createCopilotFetch(wait: Wait = pause) {
  let gaveUpAt = Number.NEGATIVE_INFINITY

  /** Sends until GitHub takes it, or the limit is not one to wait for. */
  const sendPastLimit = async (
    send: () => Promise<Response>,
    signal?: AbortSignal | null,
  ): Promise<Response> => {
    let left = LONGEST_WAIT_MS
    for (let attempt = 0; ; attempt++) {
      const response = await send()
      if (response.status !== 429) return response
      // The SDK sends a refused request again by itself: it has waited already.
      if (Date.now() - gaveUpAt < LONGEST_WAIT_MS) return response
      const ms = askedWait(response) ?? LIMIT_WAITS_MS[attempt]
      if (ms === undefined || ms > left) {
        gaveUpAt = Date.now()
        return response
      }
      left -= ms
      logger.info('GitHub Copilot is limiting requests: waiting', { ms })
      await response.body?.cancel().catch(() => undefined)
      await wait(ms, signal)
    }
  }

  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers as HeadersInit)

    headers.set('Openai-Intent', 'conversation-edits')
    headers.set('x-initiator', 'user')

    let body = init?.body
    if (body && typeof body === 'string') {
      try {
        const json = JSON.parse(body)
        if (hasImageContent(json)) {
          headers.set('Copilot-Vision-Request', 'true')
          await shrinkImages(json)
          body = JSON.stringify(json)
        }
      } catch {
        // Not JSON or resize failed, send as-is
      }
    }

    return sendPastLimit(
      () => fetch(input, { ...init, headers, body }),
      init?.signal,
    )
  }
}

type Wait = (ms: number, signal?: AbortSignal | null) => Promise<void>

/** Ends early, with the abort's error, when the user presses Stop. */
function pause(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const stop = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  })
}

/** The wait the response asks for, in milliseconds. */
function askedWait(response: Response): number | undefined {
  const seconds = Number(response.headers.get('retry-after') ?? Number.NaN)
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

function hasImageContent(body: Record<string, unknown>): boolean {
  if (!Array.isArray(body.messages)) return false
  for (const msg of body.messages) {
    if (!Array.isArray(msg?.content)) continue
    for (const part of msg.content) {
      if (part?.type === 'image_url') return true
    }
  }
  return false
}

// Resize images following VS Code's algorithm for OpenAI vision token optimization
async function shrinkImages(body: Record<string, unknown>): Promise<void> {
  if (!Array.isArray(body.messages)) return

  for (const msg of body.messages) {
    if (!Array.isArray(msg?.content)) continue
    for (const part of msg.content) {
      if (part?.type !== 'image_url' || !part.image_url) continue

      const url = part.image_url.url as string
      if (!url?.startsWith('data:')) continue

      try {
        const resized = await resizeDataUrl(url)
        if (resized) part.image_url.url = resized
      } catch (err) {
        logger.warn('Failed to resize image for Copilot', {
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }
}

async function resizeDataUrl(dataUrl: string): Promise<string | null> {
  const commaIdx = dataUrl.indexOf(',')
  if (commaIdx === -1) return null

  const base64Data = dataUrl.substring(commaIdx + 1)
  const buffer = Buffer.from(base64Data, 'base64')

  const image = await Jimp.fromBuffer(buffer)
  const origWidth = image.width
  const origHeight = image.height
  if (!origWidth || !origHeight) return null

  let width = origWidth
  let height = origHeight

  // Skip if already within both limits (no resize step will fire)
  if (
    Math.max(width, height) <= MAX_LONG_SIDE &&
    Math.min(width, height) <= MAX_SHORT_SIDE
  ) {
    return null
  }

  // Step 1: scale longest side to 2048
  if (width > MAX_LONG_SIDE || height > MAX_LONG_SIDE) {
    const scale = MAX_LONG_SIDE / Math.max(width, height)
    width = Math.round(width * scale)
    height = Math.round(height * scale)
  }

  // Step 2: scale shortest side to 768
  const shortSide = Math.min(width, height)
  if (shortSide > MAX_SHORT_SIDE) {
    const scale = MAX_SHORT_SIDE / shortSide
    width = Math.round(width * scale)
    height = Math.round(height * scale)
  }

  image.resize({ w: width, h: height })

  // Jimp always outputs with alpha; use PNG for alpha sources, JPEG otherwise
  const hasAlpha = image.hasAlpha()
  const mime = hasAlpha ? 'image/png' : 'image/jpeg'
  const resizedBuffer = hasAlpha
    ? await image.getBuffer('image/png')
    : await image.getBuffer('image/jpeg', { quality: 75 })

  const originalKB = Math.round(base64Data.length / 1024)
  const resizedB64 = resizedBuffer.toString('base64')
  const resizedKB = Math.round(resizedB64.length / 1024)
  logger.debug('Resized image for Copilot', {
    original: `${origWidth}x${origHeight} (${originalKB}KB)`,
    resized: `${width}x${height} (${resizedKB}KB)`,
  })

  return `data:${mime};base64,${resizedB64}`
}
