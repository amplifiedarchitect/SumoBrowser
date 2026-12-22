/**
 * @license
 * Copyright 2025 BrowserOS
 */

import { afterEach, describe, expect, it } from 'bun:test'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  acpAdaptersDir,
  resolveBundledBun,
  withBundledBunAcpAdapterEnv,
} from '../../../src/lib/agents/host-acp/bundled-bun'

describe('bundled Bun helpers', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => rm(dir, { recursive: true, force: true })),
    )
    tempDirs.length = 0
  })

  it('resolves the macOS bundled Bun executable', async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), 'sumo-bun-'))
    tempDirs.push(resourcesDir)
    const bunPath = join(resourcesDir, 'bin', 'sumo_server')
    await mkdir(dirname(bunPath), { recursive: true })
    await writeFile(bunPath, '#!/bin/sh\n')
    await chmod(bunPath, 0o755)

    expect(resolveBundledBun({ resourcesDir, platform: 'darwin' })).toBe(
      bunPath,
    )
  })

  it('resolves the Linux bundled Bun executable', async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), 'sumo-bun-'))
    tempDirs.push(resourcesDir)
    const bunPath = join(resourcesDir, 'bin', 'sumo_server')
    await mkdir(dirname(bunPath), { recursive: true })
    await writeFile(bunPath, '#!/bin/sh\n')
    await chmod(bunPath, 0o755)

    expect(resolveBundledBun({ resourcesDir, platform: 'linux' })).toBe(bunPath)
  })

  it('resolves the Windows bundled Bun executable', async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), 'sumo-bun-'))
    tempDirs.push(resourcesDir)
    const bunPath = join(resourcesDir, 'bin', 'sumo_server.exe')
    await mkdir(dirname(bunPath), { recursive: true })
    await writeFile(bunPath, 'MZ')

    expect(resolveBundledBun({ resourcesDir, platform: 'win32' })).toBe(bunPath)
  })

  it('ignores non-executable bundled Bun files on macOS', async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), 'sumo-bun-'))
    tempDirs.push(resourcesDir)
    const bunPath = join(resourcesDir, 'bin', 'sumo_server')
    await mkdir(dirname(bunPath), { recursive: true })
    await writeFile(bunPath, '#!/bin/sh\n')
    await chmod(bunPath, 0o644)

    expect(resolveBundledBun({ resourcesDir, platform: 'darwin' })).toBeNull()
  })

  it('ignores non-executable bundled Bun files on Linux', async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), 'sumo-bun-'))
    tempDirs.push(resourcesDir)
    const bunPath = join(resourcesDir, 'bin', 'sumo_server')
    await mkdir(dirname(bunPath), { recursive: true })
    await writeFile(bunPath, '#!/bin/sh\n')
    await chmod(bunPath, 0o644)

    expect(resolveBundledBun({ resourcesDir, platform: 'linux' })).toBeNull()
  })

  it('ignores bundled Bun on unsupported platforms', async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), 'sumo-bun-'))
    tempDirs.push(resourcesDir)
    const bunPath = join(resourcesDir, 'bin', 'sumo_server')
    await mkdir(dirname(bunPath), { recursive: true })
    await writeFile(bunPath, '#!/bin/sh\n')

    expect(resolveBundledBun({ resourcesDir, platform: 'freebsd' })).toBeNull()
  })

  it('gives the agent shell node and bun commands after its own PATH', async () => {
    const sumoDir = await mkdtemp(join(tmpdir(), 'sumo-dir-'))
    tempDirs.push(sumoDir)

    const env = withBundledBunAcpAdapterEnv({
      bunPath: '/opt/sumo/sumo_server',
      sumoDir,
      env: { PATH: '/home/me/.nvm/bin:/usr/bin' },
      platform: 'darwin',
    })

    const commands = join(sumoDir, 'cache', 'acp-node-shim')
    expect(env.PATH).toBe(`/home/me/.nvm/bin:/usr/bin:${commands}`)
    expect(env.SUMO_BUN).toBe('/opt/sumo/sumo_server')
    expect(env.BUN_INSTALL_CACHE_DIR).toBe(
      join(sumoDir, 'cache', 'bun-install'),
    )
    for (const name of ['node', 'bun']) {
      const { mode } = await stat(join(commands, name))
      expect(mode & 0o111).not.toBe(0)
    }
  })

  it('runs a script with the node command on the given Bun', async () => {
    const sumoDir = await mkdtemp(join(tmpdir(), 'sumo-dir-'))
    tempDirs.push(sumoDir)
    const env = withBundledBunAcpAdapterEnv({
      bunPath: process.execPath,
      sumoDir,
      env: { PATH: '/usr/bin:/bin' },
      platform: 'linux',
    })
    const script = join(sumoDir, 'hello.js')
    await writeFile(
      script,
      'console.log(process.argv[2], process.env.BUN_BE_BUN)',
    )

    const node = join(sumoDir, 'cache', 'acp-node-shim', 'node')
    const run = Bun.spawnSync([node, script, 'two words'], { env })
    expect(run.stderr.toString()).toBe('')
    expect(run.stdout.toString()).toBe('two words undefined\n')
  })

  it('writes .cmd commands on Windows, without the path in their text', async () => {
    const sumoDir = await mkdtemp(join(tmpdir(), 'sumo-dir-'))
    tempDirs.push(sumoDir)
    const env = withBundledBunAcpAdapterEnv({
      bunPath: 'C:\\Users\\José\\sumo_server.exe',
      sumoDir,
      env: { Path: 'C:\\Windows' },
      platform: 'win32',
    })

    const commands = join(sumoDir, 'cache', 'acp-node-shim')
    expect(env.Path).toBe(`C:\\Windows;${commands}`)
    for (const name of ['node.cmd', 'bun.cmd']) {
      const text = await readFile(join(commands, name), 'utf8')
      expect(text).toContain('@set BUN_BE_BUN=1\r\n@"%SUMO_BUN%" ')
      expect(text).not.toContain('José')
    }
  })

  it('leaves the PATH alone without a Sumo folder', () => {
    const env = withBundledBunAcpAdapterEnv({
      bunPath: '/opt/sumo/sumo_server',
      env: { PATH: '/usr/bin' },
      platform: 'linux',
    })
    expect(env).toEqual({ PATH: '/usr/bin', SUMO_BUN: '/opt/sumo/sumo_server' })
  })

  it('keeps adapters in the Sumo folder, or the temporary one without it', () => {
    expect(acpAdaptersDir('/home/me/.sumo')).toBe(
      join('/home/me/.sumo', 'cache', 'acp-adapters'),
    )
    expect(acpAdaptersDir(' ')).toBe(join(tmpdir(), 'sumo-acp-adapters'))
  })
})
