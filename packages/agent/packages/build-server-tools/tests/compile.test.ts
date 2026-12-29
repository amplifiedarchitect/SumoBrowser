import { beforeAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { compileArgs } from '../src/compile'
import { resolveTargets } from '../src/targets'

const OS: Record<string, string> = { darwin: 'darwin', win32: 'windows' }
const NATIVE = `${OS[process.platform] ?? 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
const PROGRAM = resolve(import.meta.dir, '../../../apps/server/src/program.ts')

/**
 * Names as a minified bundle has them: `list` passes the function `$10`, declared after it. Bun must run it
 * as it is: renaming a parameter `$` to a free-looking `$<n>` makes calls to that function reach the parameter.
 */
const MINIFIED = `
var $ = globalThis;
function $2(a) { return a + 2 }
function $3(a) { return a + 3 }
function $4(a) { return a + 4 }
function $5(a) { return a + 5 }
function $6(a) { return a + 6 }
function $7(a) { return a + 7 }
function $8(a) { return a + 8 }
function $9(a) { return a + 9 }
class Store { list($ = {}) { return [$.first ?? 1].map($10) } }
function $10(a) { return a + 10 }
`
const code = (name: string) => `// @bun
${MINIFIED}
const { updateCode } = globalThis[Symbol.for('sumo.installed-program')];
console.log(JSON.stringify({
  code: '${name}',
  sums: [$ === globalThis, $2($3($4($5($6($7($8($9(0)))))))), new Store().list({ first: 5 })[0]],
  args: process.argv.slice(2),
  file: new URL('./x', import.meta.url).protocol,
  updateCode,
}));
`

describe('the installed program', () => {
  // One fixed folder: the compiled program is large, and the next run writes over it.
  const dir = join(tmpdir(), 'sumo-compile-args-test')
  const program = join(dir, 'program.exe')
  // As a user's folder may be named.
  const update = join(dir, "a b#c%20d'é", 'server.code.gz')

  function run(...args: string[]) {
    const done = spawnSync(program, args, { encoding: 'utf8' })
    return { status: done.status, out: done.stdout && JSON.parse(done.stdout) }
  }

  beforeAll(() => {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(join(update, '..'), { recursive: true })
    writeFileSync(join(dir, 'server.code'), code('own'))
    writeFileSync(update, gzipSync(code('update')))
    const [target] = resolveTargets(NATIVE)
    const args = compileArgs(PROGRAM, join(dir, 'server.code'), program, target)
    const built = spawnSync('bun', args, { encoding: 'utf8' })
    if (built.status !== 0) throw new Error(built.stderr)
  }, 60_000)

  it('runs its own code, every call on its own function', () => {
    expect(run('--config=x', 'y').out).toEqual({
      code: 'own',
      sums: [true, 44, 15],
      args: ['--config=x', 'y'],
      file: 'file:',
      updateCode: null,
    })
  })

  it("runs an update's packed code instead, with the same arguments", () => {
    expect(run(`--code=${update}`, '--config=x', 'y').out).toEqual({
      code: 'update',
      sums: [true, 44, 15],
      args: ['--config=x', 'y'],
      file: 'file:',
      updateCode: update,
    })
  })

  it('fails on a missing or damaged update, for the browser to fall back', () => {
    expect(
      run(`--code=${join(dir, 'none', 'server.code.gz')}`).status,
    ).not.toBe(0)
    const damaged = join(dir, 'server.code.gz')
    writeFileSync(damaged, gzipSync(code('update')).subarray(0, 300))
    expect(run(`--code=${damaged}`).status).not.toBe(0)
  })
})
