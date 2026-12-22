/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The compiled server program holds a whole Bun, and Sumo ships no second one.
 * Started with BUN_BE_BUN=1 the program is that Bun. The adapters of Claude Code
 * and Codex are npm packages for Node: this module installs one with that Bun
 * and runs it. Node built-ins only: it loads before the server does.
 */

import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'

/** First argument that makes the server program run an ACP adapter instead. */
export const ACP_ADAPTER_FLAG = '--acp-adapter'

/**
 * Drops the switch from the environment before a script starts, so that no
 * program the script starts takes it: every program compiled with Bun obeys it.
 */
export const FORGET_BUN_SWITCH = `data:text/javascript;base64,${Buffer.from(
  'delete process.env.BUN_BE_BUN',
).toString('base64')}`

const STALE_INSTALL_MS = 60 * 60 * 1000
const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

export interface AcpAdapterLaunch {
  /** npm package with its version range, e.g. `@scope/name@^1.2.3`. */
  packageSpec: string
  /** Name of the program in the package. */
  bin: string
  /** Folder that holds the installed adapters. */
  adaptersDir: string
  env: Record<string, string>
}

/** The arguments that make the server program run this adapter. */
export function acpAdapterArgs(launch: AcpAdapterLaunch): string[] {
  const { packageSpec, bin, adaptersDir, env } = launch
  // The package and program stay readable: acpx tells Claude's adapter by them.
  return [
    ACP_ADAPTER_FLAG,
    packageSpec,
    bin,
    Buffer.from(JSON.stringify({ adaptersDir, env })).toString('base64url'),
  ]
}

export function parseAcpAdapterArgs(args: string[]): AcpAdapterLaunch | null {
  const [flag, packageSpec, bin, payload] = args
  if (flag !== ACP_ADAPTER_FLAG || !packageSpec || !bin || !payload) return null
  const { adaptersDir, env } = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8'),
  )
  return { packageSpec, bin, adaptersDir, env }
}

/**
 * Runs what the arguments ask of Bun and ends the process with its exit code.
 * Returns false when they are the server's own.
 */
export async function runBunRole(args: string[]): Promise<boolean> {
  const launch = parseAcpAdapterArgs(args)
  if (launch) {
    Object.assign(process.env, launch.env)
    process.exit(await runScript([installAcpAdapter(launch)]))
  }
  // Codex's adapter starts Codex with `process.execPath <script>`, as under Node.
  if (args[0] && isAbsolute(args[0]) && /\.[cm]?js$/i.test(args[0])) {
    process.exit(await runScript(args))
  }
  return false
}

/** Installs the adapter once per version range; returns the script to run. */
export function installAcpAdapter(
  launch: Pick<AcpAdapterLaunch, 'packageSpec' | 'bin' | 'adaptersDir'>,
  addPackage: (packageSpec: string, cwd: string) => void = bunAdd,
): string {
  const { packageSpec, bin } = launch
  const root = join(launch.adaptersDir, bin)
  const name = packageSpec.slice(0, packageSpec.lastIndexOf('@'))
  const version = packageSpec.slice(name.length + 1)
  const dir = join(root, version.replace(/[^\w.-]+/g, '_'))
  const installed = adapterScript(dir, name, bin)
  if (installed) return installed

  // Installed beside its place and moved there whole: a killed install, or two
  // conversations starting at once, never leave half a package to run.
  const partial = `${dir}.${process.pid}`
  rmSync(partial, { recursive: true, force: true })
  mkdirSync(partial, { recursive: true })
  try {
    writeFileSync(join(partial, 'package.json'), '{}\n')
    addPackage(packageSpec, partial)
    if (!adapterScript(partial, name, bin)) {
      throw new Error(`${packageSpec} has no program "${bin}"`)
    }
    if (!adapterScript(dir, name, bin)) {
      rmSync(dir, { recursive: true, force: true })
    }
    movePackage(partial, dir)
  } finally {
    rmSync(partial, { recursive: true, force: true })
  }
  const script = adapterScript(dir, name, bin)
  if (!script) throw new Error(`Could not install ${packageSpec} in ${dir}`)
  removeStaleInstalls(root, dir)
  return script
}

function bunAdd(packageSpec: string, cwd: string): void {
  // The adapter's stdout carries the protocol: Bun's words go to stderr.
  const result = spawnSync(process.execPath, ['add', '--silent', packageSpec], {
    cwd,
    env: { ...process.env, BUN_BE_BUN: '1' },
    stdio: ['ignore', 2, 2],
    windowsHide: true,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `Installing ${packageSpec} failed (exit code ${result.status})`,
    )
  }
}

function adapterScript(dir: string, name: string, bin: string): string | null {
  const packageDir = join(dir, 'node_modules', name)
  try {
    const manifest = JSON.parse(
      readFileSync(join(packageDir, 'package.json'), 'utf8'),
    )
    const path =
      typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.[bin]
    const script = path ? join(packageDir, path) : null
    return script && existsSync(script) ? script : null
  } catch {
    return null
  }
}

/** Virus scanners hold new files for a moment, and Windows then refuses the move. */
function movePackage(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to)
      return
    } catch (error) {
      if (existsSync(join(to, 'node_modules'))) return
      if (attempt === 20) throw error
      Bun.sleepSync(250)
    }
  }
}

/** Removes other version ranges and dead installs; a running one keeps its files. */
function removeStaleInstalls(root: string, current: string): void {
  for (const entry of readdirSync(root)) {
    const dir = join(root, entry)
    try {
      if (dir === current) continue
      if (Date.now() - statSync(dir).mtimeMs < STALE_INSTALL_MS) continue
      rmSync(dir, { recursive: true, force: true })
    } catch {}
  }
}

function runScript(args: string[]): Promise<number> {
  const child = spawn(
    process.execPath,
    ['--preload', FORGET_BUN_SWITCH, ...args],
    {
      env: { ...process.env, BUN_BE_BUN: '1' },
      stdio: 'inherit',
      windowsHide: true,
    },
  )
  for (const signal of FORWARDED_SIGNALS) {
    process.on(signal, () => child.kill(signal))
  }
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
}
