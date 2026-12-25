import { describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileArgs } from '../src/compile'
import { resolveTargets } from '../src/targets'

const OS: Record<string, string> = { darwin: 'darwin', win32: 'windows' }
const NATIVE = `${OS[process.platform] ?? 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`

/** Names as a minified bundle has them: `list` passes the function `$10`, declared after it. */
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
console.log($ === globalThis, $2($3($4($5($6($7($8($9(0)))))))), new Store().list({ first: 5 })[0]);
`
const PRINTS = 'true 44 15\n'

describe('compileArgs', () => {
  it('keeps every call of a minified bundle on its own function', () => {
    // One fixed folder: the compiled program is large, and the next run writes over it.
    const dir = join(tmpdir(), 'sumo-compile-args-test')
    mkdirSync(dir, { recursive: true })
    const entry = join(dir, 'bundle.js')
    const program = join(dir, 'program.exe')
    writeFileSync(entry, MINIFIED)
    expect(execFileSync('bun', [entry], { encoding: 'utf8' })).toBe(PRINTS)

    const [target] = resolveTargets(NATIVE)
    execFileSync('bun', compileArgs(entry, program, target), { stdio: 'pipe' })
    expect(execFileSync(program, { encoding: 'utf8' })).toBe(PRINTS)
  }, 60_000)
})
