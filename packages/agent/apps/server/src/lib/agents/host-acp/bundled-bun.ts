/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import {
  accessSync,
  chmodSync,
  constants,
  mkdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installedProgram } from '../../installed-program'
import { FORGET_BUN_SWITCH } from './bun-role'

const BUNDLED_BUN_RELATIVE_PATH = join('bin', 'sumo_server')
const WINDOWS_BUNDLED_BUN_RELATIVE_PATH = join('bin', 'sumo_server.exe')

/**
 * Resolves the Bun that runs ACP adapter packages: the packaged server program,
 * which holds the only Bun Sumo ships (bun-role.ts). Running code knows its own
 * program: an update's resources folder has none.
 */
export function resolveBundledBun(input: {
  resourcesDir?: string | null
  platform?: NodeJS.Platform
}): string | null {
  const program = installedProgram()
  if (program) return program
  const platform = input.platform ?? process.platform
  const relativePath = bundledBunRelativePath(platform)
  if (!relativePath) return null
  const resourcesDir = input.resourcesDir?.trim()
  if (!resourcesDir) return null

  const candidate = join(resourcesDir, relativePath)
  try {
    if (!statSync(candidate).isFile()) return null
    if (platform !== 'win32') {
      accessSync(candidate, constants.X_OK)
    }
    return candidate
  } catch {
    return null
  }
}

/** Folder that holds the installed ACP adapters. */
export function acpAdaptersDir(sumoDir?: string | null): string {
  const dir = sumoDir?.trim()
  return dir
    ? join(dir, 'cache', 'acp-adapters')
    : join(tmpdir(), 'sumo-acp-adapters')
}

/**
 * Builds the environment of an ACP adapter that runs on Sumo's Bun. Its agent's
 * shell gets `node` and `bun` commands on that Bun, after the user's own PATH:
 * they serve a computer that has neither.
 */
export function withBundledBunAcpAdapterEnv(input: {
  bunPath: string
  sumoDir?: string | null
  env?: Record<string, string | undefined>
  platform?: NodeJS.Platform
}): Record<string, string> {
  const platform = input.platform ?? process.platform
  const sourceEnv = input.env ?? process.env
  const env = input.env ? stringEnv(input.env) : {}
  const pathKey = pathEnvKey(sourceEnv, platform)
  const delimiter = platform === 'win32' ? ';' : ':'
  const sumoDir = input.sumoDir?.trim()
  const pathEntries = [
    ...(sourceEnv[pathKey] ?? '').split(delimiter),
    sumoDir ? ensureBunCommands(sumoDir, platform) : null,
  ].filter((entry): entry is string => Boolean(entry))

  env[pathKey] = dedupe(pathEntries).join(delimiter)
  env.SUMO_BUN = input.bunPath
  if (sumoDir) {
    env.BUN_INSTALL_CACHE_DIR = join(sumoDir, 'cache', 'bun-install')
  }
  return env
}

function bundledBunRelativePath(platform: NodeJS.Platform): string | null {
  if (platform === 'darwin' || platform === 'linux') {
    return BUNDLED_BUN_RELATIVE_PATH
  }
  if (platform === 'win32') {
    return WINDOWS_BUNDLED_BUN_RELATIVE_PATH
  }
  return null
}

/**
 * Writes the `node` and `bun` commands. They find the program in SUMO_BUN, so
 * their text needs no user folder name, which a .cmd file can't spell safely.
 */
function ensureBunCommands(
  sumoDir: string,
  platform: NodeJS.Platform,
): string | null {
  const dir = join(sumoDir, 'cache', 'acp-node-shim')
  const commands = { node: `--preload "${FORGET_BUN_SWITCH}" `, bun: '' }
  try {
    mkdirSync(dir, { recursive: true })
    for (const [name, options] of Object.entries(commands)) {
      // Windows needs both: Git Bash runs the first, everything else the .cmd.
      const script = join(dir, name)
      writeFileSync(
        script,
        `#!/bin/sh\nBUN_BE_BUN=1 exec "$SUMO_BUN" ${options}"$@"\n`,
      )
      if (platform === 'win32') {
        writeFileSync(
          `${script}.cmd`,
          `@setlocal\r\n@set BUN_BE_BUN=1\r\n@"%SUMO_BUN%" ${options}%*\r\n`,
        )
      } else {
        chmodSync(script, 0o755)
      }
    }
    return dir
  } catch {
    return null
  }
}

function stringEnv(
  env: Record<string, string | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

function pathEnvKey(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
): string {
  if (platform !== 'win32') return 'PATH'
  return Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'Path'
}

function dedupe(values: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}
