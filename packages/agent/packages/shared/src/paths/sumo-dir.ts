/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { PATHS } from '../constants/paths'

let given: string | null = null

/**
 * The folder the browser gave this server: each data folder has its own. Kept here and not in the
 * environment, which every program the assistant starts would take over, another Sumo too.
 */
export function useSumoDir(dir: string): void {
  given = dir
}

/** Where the assistant keeps chats, providers and sign-ins. */
export function getSumoDir(): string {
  return given || getUserSumoDir()
}

/** One for all of the user's data folders: only for programs, which hold nothing of a person. */
export function getUserSumoDir(): string {
  const override = process.env.SUMO_DIR?.trim()
  if (override) return override
  const dirName =
    process.env.NODE_ENV === 'development'
      ? PATHS.DEV_SUMO_DIR_NAME
      : PATHS.SUMO_DIR_NAME
  return join(homedir(), dirName)
}
