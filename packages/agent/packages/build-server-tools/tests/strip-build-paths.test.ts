import { describe, expect, it } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROJECT_ROOT, stripBuildPaths } from '../src/strip-build-paths'

describe('stripBuildPaths', () => {
  it('rewrites inlined build-machine paths relative to the project', () => {
    const dir = mkdtempSync(join(tmpdir(), 'strip-build-paths-'))
    mkdirSync(join(dir, 'chunks'))
    const root = '/build/machine/agent'
    writeFileSync(
      join(dir, 'chunks', 'server.js'),
      `var __dirname2 = "${root}/node_modules/pino/lib"; var r = "${root}";`,
    )
    writeFileSync(join(dir, 'asset.wasm.txt'), `${root}/kept`)

    expect(stripBuildPaths(dir, root)).toBe(1)
    expect(readFileSync(join(dir, 'chunks', 'server.js'), 'utf8')).toBe(
      'var __dirname2 = "./node_modules/pino/lib"; var r = ".";',
    )
    expect(readFileSync(join(dir, 'asset.wasm.txt'), 'utf8')).toBe(
      `${root}/kept`,
    )
  })

  it('defaults to the agent workspace root', () => {
    expect(
      existsSync(
        join(PROJECT_ROOT, 'packages/build-server-tools/package.json'),
      ),
    ).toBe(true)
  })
})
