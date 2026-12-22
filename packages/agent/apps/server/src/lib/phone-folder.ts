/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the folder a paired phone's chats work in. A phone
 * never names a folder on the PC (a folder brings
 * the shell and file tools); the person at the PC may give phone chats one, in
 * Settings, off by default. Precedence: a thread's own folder, then this one,
 * then none. Kept beside the database in the Sumo folder.
 */

import { readFile, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { getSumoDir } from './sumo-dir'

export interface PhoneFolderSetting {
  enabled: boolean
  path: string | null
}

const OFF: PhoneFolderSetting = { enabled: false, path: null }

export function phoneFolderFile(dir: string = getSumoDir()): string {
  return join(dir, 'phone-folder.json')
}

export async function readPhoneFolder(
  file: string = phoneFolderFile(),
): Promise<PhoneFolderSetting> {
  try {
    const raw = JSON.parse(
      await readFile(file, 'utf8'),
    ) as Partial<PhoneFolderSetting>
    return {
      enabled: raw.enabled === true,
      path: typeof raw.path === 'string' && raw.path ? raw.path : null,
    }
  } catch {
    return OFF
  }
}

async function isFolder(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isDirectory() === true
}

/** Saves the setting; a path must be an existing folder given in full. */
export async function writePhoneFolder(
  setting: PhoneFolderSetting,
  file: string = phoneFolderFile(),
): Promise<PhoneFolderSetting> {
  const path = setting.path?.trim() || null
  if (path && (!isAbsolute(path) || !(await isFolder(path)))) {
    throw new Error(`${path} is not a folder on this PC.`)
  }
  if (setting.enabled && !path) {
    throw new Error('Choose a folder before turning this on.')
  }
  const next = { enabled: setting.enabled, path }
  await writeFile(file, JSON.stringify(next), { mode: 0o600 })
  return next
}

/** The folder a phone chat works in: the thread's own, else the setting's, else none. */
export async function phoneWorkingDir(
  threadFolder: string | undefined,
  file: string = phoneFolderFile(),
): Promise<string | undefined> {
  if (threadFolder) return threadFolder
  const setting = await readPhoneFolder(file)
  if (!setting.enabled || !setting.path) return undefined
  return (await isFolder(setting.path)) ? setting.path : undefined
}
