/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  acpAdapterArgs,
  installAcpAdapter,
  parseAcpAdapterArgs,
} from '../../../../src/lib/agents/host-acp/bun-role'

const BUN_ROLE = join(
  import.meta.dir,
  '../../../../src/lib/agents/host-acp/bun-role.ts',
)

let root: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'sumo-bun-role-'))
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

function fakeAdd(files: Record<string, string>) {
  const calls: string[] = []
  const add = (packageSpec: string, cwd: string) => {
    calls.push(packageSpec)
    for (const [name, text] of Object.entries(files)) {
      const path = join(cwd, 'node_modules/@scope/adapter', name)
      mkdirSync(join(path, '..'), { recursive: true })
      writeFileSync(path, text)
    }
  }
  return { add, calls }
}

const PACKAGE = {
  'package.json': JSON.stringify({ bin: { adapter: 'dist/index.js' } }),
  'dist/index.js': '',
}

describe('the server program as Bun', () => {
  // The compiled program is the only Bun an install has: a real one runs a real
  // package here, with no other Bun or Node on its PATH.
  it('installs an adapter and runs it, and no child program inherits the switch', async () => {
    const adapter = join(root, 'package')
    mkdirSync(adapter)
    writeFileSync(
      join(adapter, 'package.json'),
      JSON.stringify({
        name: 'adapter',
        version: '1.0.0',
        type: 'module',
        bin: { 'the-adapter': 'index.js' },
      }),
    )
    writeFileSync(
      join(adapter, 'index.js'),
      `import { spawnSync } from 'node:child_process'
       import { fileURLToPath } from 'node:url'
       const child = fileURLToPath(new URL('./child.cjs', import.meta.url))
       const run = (command, args) =>
         spawnSync(command, args, { env: process.env, encoding: 'utf8' }).stdout
       console.log(JSON.stringify({
         main: import.meta.main,
         configured: process.env.CONFIGURED,
         own: process.env.BUN_BE_BUN,
         child: JSON.parse(run(process.execPath, [child, 'argument'])),
         shell: run('/bin/sh', ['-c', 'echo "[$BUN_BE_BUN]"']).trim(),
       }))
       process.exit(7)`,
    )
    writeFileSync(
      join(adapter, 'child.cjs'),
      `if (require.main === module) console.log(JSON.stringify({
         args: process.argv.slice(2), own: process.env.BUN_BE_BUN }))`,
    )

    const entry = join(root, 'entry.ts')
    writeFileSync(
      entry,
      `import { runBunRole } from ${JSON.stringify(BUN_ROLE)}
       if (!(await runBunRole(process.argv.slice(2)))) console.log('the server')`,
    )
    const program = join(root, 'sumo_server')
    const build = Bun.spawnSync(
      [process.execPath, 'build', '--compile', entry, '--outfile', program],
      { stdout: 'pipe', stderr: 'pipe' },
    )
    expect(build.stderr.toString()).not.toContain('error')

    const env = { HOME: root, PATH: join(root, 'nothing') }
    const server = Bun.spawnSync([program, '--config=server.json'], { env })
    expect(server.stdout.toString()).toBe('the server\n')

    const run = Bun.spawnSync(
      [
        program,
        ...acpAdapterArgs({
          packageSpec: `adapter@file:${adapter}`,
          bin: 'the-adapter',
          adaptersDir: join(root, 'adapters'),
          env: { CONFIGURED: 'yes' },
        }),
      ],
      { env },
    )
    // One line: what Bun says of the install must not reach the protocol.
    expect(JSON.parse(run.stdout.toString())).toEqual({
      main: true,
      configured: 'yes',
      child: { args: ['argument'] },
      shell: '[]',
    })
    expect(run.exitCode).toBe(7)
  }, 60_000)

  it('leaves the server its own arguments', () => {
    expect(parseAcpAdapterArgs(['--config=/tmp/server.json'])).toBeNull()
    expect(parseAcpAdapterArgs([])).toBeNull()
  })
})

describe('installAcpAdapter', () => {
  const adapter = (name: string) => ({
    packageSpec: '@scope/adapter@^1.2.3',
    bin: 'adapter',
    adaptersDir: join(root, name),
  })

  it('installs a version range once', () => {
    const { add, calls } = fakeAdd(PACKAGE)
    const script = installAcpAdapter(adapter('once'), add)
    expect(script).toBe(
      join(
        root,
        'once/adapter/_1.2.3/node_modules/@scope/adapter/dist/index.js',
      ),
    )
    expect(installAcpAdapter(adapter('once'), add)).toBe(script)
    expect(calls).toEqual(['@scope/adapter@^1.2.3'])
  })

  it('keeps nothing of an install that failed', () => {
    const launch = adapter('failed')
    expect(() =>
      installAcpAdapter(launch, () => {
        throw new Error('no network')
      }),
    ).toThrow('no network')
    expect(() =>
      installAcpAdapter(launch, fakeAdd({ 'package.json': '{}' }).add),
    ).toThrow('has no program "adapter"')
    expect(readdirSync(join(launch.adaptersDir, 'adapter'))).toEqual([])
    expect(installAcpAdapter(launch, fakeAdd(PACKAGE).add)).toContain('_1.2.3')
  })

  it('replaces half a package and removes old versions, not a recent one', () => {
    const launch = adapter('old')
    const dir = (name: string) => join(launch.adaptersDir, 'adapter', name)
    mkdirSync(join(dir('_1.2.3'), 'node_modules/@scope'), { recursive: true })
    mkdirSync(dir('_1.0.0'))
    mkdirSync(dir('_1.1.0'))
    const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
    utimesSync(dir('_1.0.0'), longAgo, longAgo)

    installAcpAdapter(launch, fakeAdd(PACKAGE).add)
    expect(existsSync(dir('_1.0.0'))).toBe(false)
    expect(readdirSync(join(launch.adaptersDir, 'adapter')).sort()).toEqual([
      '_1.1.0',
      '_1.2.3',
    ])
  })
})
