/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a file link in a reply opens. A file the browser shows
 * (HTML, pictures, PDF, text, Markdown, JSON) opens in a new tab in front; any
 * other file, or a folder, is shown in the file manager by the panel
 * (chrome.sumo.showItemInFolder). A relative path is read against the chat's
 * working folder; a WSL path (/mnt/c/...) is read as its Windows drive path.
 * A path that is not there gets plain words, never a silent click.
 */

import { stat } from 'node:fs/promises'
import { extname, isAbsolute, join, win32 } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zValidator } from '@hono/zod-validator'
import type { Browser } from '@sumo/browser-core/browser'
import { isNetworkPath } from '@sumo/shared/paths/network-path'
import { Hono } from 'hono'
import { z } from 'zod'

/** Files a browser tab shows by itself. */
export const VIEWABLE_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.avif',
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.log',
  '.xml',
  '.mp4',
  '.webm',
  '.mp3',
  '.wav',
  '.ogg',
])

export type LinkTarget =
  | { ok: true; path: string }
  | { ok: false; error: string }

/** The absolute path a link points at, on this machine. */
export function resolveLinkPath(
  raw: string,
  base: string | undefined,
  platform: NodeJS.Platform = process.platform,
): LinkTarget {
  let path = raw.trim()
  if (path.startsWith('file:')) {
    try {
      path = decodeURIComponent(new URL(path).pathname)
    } catch {
      return { ok: false, error: `"${raw}" is not a file path.` }
    }
    // file:///C:/x -> C:/x
    if (/^\/[a-zA-Z]:\//.test(path)) path = path.slice(1)
  }
  if (platform === 'win32') {
    const wsl = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/.exec(path)
    if (wsl)
      path = `${wsl[1].toUpperCase()}:\\${(wsl[2] ?? '').replace(/\//g, '\\')}`
  }
  const absolute =
    platform === 'win32' ? win32.isAbsolute(path) : isAbsolute(path)
  if (!absolute) {
    if (!base) {
      return {
        ok: false,
        error: `Sumo could not determine the folder of "${raw}". Choose the chat's working folder, or ask for the full path.`,
      }
    }
    path = platform === 'win32' ? win32.join(base, path) : join(base, path)
  }
  if (leavesForNetwork(path, base, platform)) {
    return {
      ok: false,
      error: `Sumo opens a network folder's files only inside the chat's working folder, and "${raw}" is outside it.`,
    }
  }
  return { ok: true, path }
}

/** A network path the user did not choose: one outside the working folder. */
export function leavesForNetwork(
  path: string,
  base: string | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== 'win32' || !isNetworkPath(path)) return false
  if (!base || !isNetworkPath(base)) return true
  const inside = win32.relative(base, path)
  return inside.startsWith('..') || win32.isAbsolute(inside)
}

const OpenFileSchema = z.object({
  path: z.string().trim().min(1).max(4096),
  base: z.string().trim().min(1).max(4096).optional(),
  windowId: z.number().int().optional(),
})

export interface OpenFileDeps {
  browser: Pick<Browser, 'newPage'>
  platform?: NodeJS.Platform
}

/** The path with its %XX escapes decoded, or null when it has none. */
export function decodePercent(path: string): string | null {
  if (!/%[0-9a-fA-F]{2}/.test(path)) return null
  try {
    const decoded = decodeURIComponent(path)
    return decoded === path ? null : decoded
  } catch {
    return null
  }
}

export function createOpenFileRoutes(deps: OpenFileDeps) {
  return new Hono().post('/', zValidator('json', OpenFileSchema), async (c) => {
    const { path: raw, base, windowId } = c.req.valid('json')
    const target = resolveLinkPath(raw, base, deps.platform)
    if (!target.ok) return c.json({ error: target.error }, 400)
    // A link cannot hold a space, so the assistant writes a bare path the
    // way a URL does (D:/Sumo%20Assistant/poker.html): the path
    // as written first, then decoded.
    let info = await stat(target.path).catch(() => null)
    const decoded = decodePercent(target.path)
    if (!info && decoded && !leavesForNetwork(decoded, base, deps.platform)) {
      info = await stat(decoded).catch(() => null)
      if (info) target.path = decoded
    }
    if (!info) {
      return c.json(
        {
          error: `Sumo can't find ${target.path}. It may have been moved, renamed or deleted.`,
        },
        404,
      )
    }
    if (
      info.isFile() &&
      VIEWABLE_EXTENSIONS.has(extname(target.path).toLowerCase())
    ) {
      await deps.browser.newPage(pathToFileURL(target.path).href, {
        background: false,
        windowId,
      })
      return c.json({ opened: 'tab' as const, path: target.path })
    }
    return c.json({ opened: 'reveal' as const, path: target.path })
  })
}
