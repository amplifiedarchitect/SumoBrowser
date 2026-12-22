/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a file the assistant made in the PC's folder opens
 * in the phone's browser. Each folder a phone's chat opened a file from gets
 * one random address per phone, http://<token>.localhost:<port>/<path>: the
 * SumoLink helper on the phone answers it by asking this PC for the file, so
 * a page of several files works and nothing new listens anywhere. The address
 * is a page origin of its own (a game's saved scores stay with it) and is
 * good for that phone and that folder only. Kept beside the database, so a
 * tab opened yesterday still loads.
 */

import { randomBytes } from 'node:crypto'
import { readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { resolveWorkspacePath } from '../tools/filesystem/path-boundary'
import { phoneFolderFile, readPhoneFolder } from './phone-folder'
import { getSumoDir } from './sumo-dir'

interface Share {
  token: string
  device: string
  root: string
  /** The folder came from Settings: turning it off there closes this too. */
  fromSettings: boolean
}

export const PHONE_FILE_TOKEN = /^[0-9a-f]{32}$/

export class PhoneFiles {
  constructor(
    private readonly file: string = join(getSumoDir(), 'phone-files.json'),
    private readonly settingsFile: string = phoneFolderFile(),
  ) {}

  /** The address that opens this file on that phone. */
  async url(
    device: string,
    port: number,
    folder: string,
    absolutePath: string,
  ): Promise<string> {
    const root = await realpath(folder)
    const shares = await this.read()
    let share = shares.find((s) => s.device === device && s.root === root)
    if (!share) {
      const setting = await readPhoneFolder(this.settingsFile)
      share = {
        token: randomBytes(16).toString('hex'),
        device,
        root,
        fromSettings: setting.enabled && setting.path === folder,
      }
      await writeFile(this.file, JSON.stringify([...shares, share]), {
        mode: 0o600,
      })
    }
    const path = relative(root, await realpath(absolutePath))
      .split(sep)
      .map(encodeURIComponent)
      .join('/')
    return `http://${share.token}.localhost:${port}/${path}`
  }

  /**
   * The file behind an address, for the phone it was made for; null when it
   * is not there, is outside the folder, is hidden (.env, .git), or the
   * person at the PC took the folder back.
   */
  async find(
    token: string,
    device: string | null,
    path: string,
  ): Promise<string | null> {
    if (!device || !PHONE_FILE_TOKEN.test(token)) return null
    const share = (await this.read()).find(
      (s) => s.token === token && s.device === device,
    )
    if (!share) return null
    if (share.fromSettings) {
      const setting = await readPhoneFolder(this.settingsFile)
      const now =
        setting.enabled && setting.path
          ? await realpath(setting.path).catch(() => null)
          : null
      if (now !== share.root) return null
    }
    const parts = path.split(/[\\/]/).filter(Boolean)
    if (parts.some((p) => p.startsWith('.'))) return null
    try {
      for (const tail of [[], ['index.html']]) {
        const wanted = [...parts, ...tail].join('/')
        if (!wanted) continue
        const found = await resolveWorkspacePath(share.root, wanted)
        if ((await stat(found)).isFile()) return found
      }
    } catch {
      // Not there, or outside the folder.
    }
    return null
  }

  private async read(): Promise<Share[]> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8'))
      return Array.isArray(raw) ? raw : []
    } catch {
      return []
    }
  }
}
