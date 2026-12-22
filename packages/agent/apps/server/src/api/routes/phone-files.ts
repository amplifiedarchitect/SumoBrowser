/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: GET /phone-files/<token>/<path>, a file of the PC's folder for
 * the paired phone it was opened on (lib/phone-files.ts). SumoLink brings the
 * request and names the phone; no one else is answered.
 */

import { type Context, Hono } from 'hono'
import { PhoneFiles } from '../../lib/phone-files'
import { phoneCallerOf } from '../services/phone-link'
import type { Env } from '../types'
import { isLocalhostRequest } from '../utils/security'

const RANGE = /^bytes=(\d*)-(\d*)$/

/** The bytes asked for ("bytes=0-", a video's seek); null: the whole file. */
export function byteRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'bad' | null {
  const m = header ? RANGE.exec(header.trim()) : null
  if (!m || (m[1] === '' && m[2] === '')) return null
  const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1])
  const end =
    m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  return start > end || start >= size ? 'bad' : { start, end }
}

export function createPhoneFilesRoutes(
  files: () => PhoneFiles = () => new PhoneFiles(),
) {
  const answer = async (c: Context<Env>) => {
    const caller = phoneCallerOf(isLocalhostRequest(c), (name) =>
      c.req.header(name),
    )
    const token = c.req.param('token') ?? ''
    const raw = new URL(c.req.url).pathname
    const at = raw.indexOf(`/${token}`)
    let path: string
    try {
      path = decodeURIComponent(raw.slice(at + token.length + 1))
    } catch {
      return c.text('Not found', 404)
    }
    const found = await files().find(token, caller?.device ?? null, path)
    if (!found) return c.text('Not found', 404)
    const file = Bun.file(found)
    const headers: Record<string, string> = {
      'Content-Type': file.type || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
    }
    const range = byteRange(c.req.header('range'), file.size)
    if (range === 'bad') {
      headers['Content-Range'] = `bytes */${file.size}`
      return new Response(null, { status: 416, headers })
    }
    if (range) {
      headers['Content-Range'] =
        `bytes ${range.start}-${range.end}/${file.size}`
      return new Response(file.slice(range.start, range.end + 1), {
        status: 206,
        headers,
      })
    }
    return new Response(file, { headers })
  }
  return new Hono<Env>().get('/:token', answer).get('/:token/*', answer)
}
