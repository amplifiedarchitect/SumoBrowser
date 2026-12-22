/**
 * Sumo: the `run` tool's code in a QuickJS sandbox (WebAssembly), never in
 * the server process. The script sees the `browser` SDK and `console`, and
 * nothing else: no Bun, process, fetch, require or files.
 *
 * Every `browser...` expression is a chain (property reads and calls) that
 * the host replays on the real session when the script awaits it, so
 * `await browser.observe(id).snapshot()` behaves as before. Values cross the
 * boundary as JSON. Reads that would reach the host's Function constructor
 * or prototypes are refused.
 *
 * Read-only: a script reads,
 * scrapes and computes, at any pace; every action (a click, typing, a key, a
 * submit, scrolling, anything done as the user) is refused before it starts
 * and goes through the act tool, one per turn, after a look at the page. A
 * script keeps at most MAX_OPEN_PAGES of its own pages open at once.
 */
import { types } from 'node:util'
import variant from '@jitl/quickjs-singlefile-mjs-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSWASMModule,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core'

export interface SandboxOutcome {
  ok: boolean
  value: unknown
  logs: string[]
  error?: Error
}

export type Step = { get: string } | { call: unknown[] }

const MEMORY_LIMIT_BYTES = 64 * 1024 * 1024
const STACK_LIMIT_BYTES = 1024 * 1024

/** Keys a script may never read on a host object: the ways out of the SDK. */
const BLOCKED_KEYS = new Set([
  'constructor',
  '__proto__',
  'prototype',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
  'call',
  'apply',
  'bind',
  'caller',
  'arguments',
])

/**
 * Reads: calls that only look, at any pace. The page the model has seen
 * (snapshot, diff, refs), the tab and window lists, screenshots, and pages
 * loaded only to read them: a known URL (`nav(id).goto(url)`,
 * `pages.newPage(url)`), search results opened by URL. The factories
 * `observe(id)`, `nav(id)` and `input(id)` only build a handle.
 */
const READ_CALLS = new Set([
  'observe',
  'observe.snapshot',
  'observe.diff',
  'observe.resolveRef',
  'nav',
  'nav.goto',
  'input',
  'pages.list',
  'pages.getInfo',
  'pages.getTabId',
  'pages.getActive',
  'pages.refresh',
  'pages.resolveTabIds',
  'pages.newPage',
  'windows.list',
  'screenshot',
  'screenshotForTarget',
  'isConnected',
  'connectionEpoch',
])

/** Raw CDP methods that only read the page or the browser. */
const CDP_READ_METHODS = new Set([
  'Accessibility.getFullAXTree',
  'Accessibility.getPartialAXTree',
  'Accessibility.queryAXTree',
  'Browser.getVersion',
  'Browser.getWindowForTarget',
  'CSS.getComputedStyleForNode',
  'DOM.describeNode',
  'DOM.getAttributes',
  'DOM.getBoxModel',
  'DOM.getDocument',
  'DOM.getOuterHTML',
  'DOM.querySelector',
  'DOM.querySelectorAll',
  'DOMSnapshot.captureSnapshot',
  'Page.captureScreenshot',
  'Page.getFrameTree',
  'Page.getLayoutMetrics',
  'Page.getNavigationHistory',
  'Target.getTargetInfo',
  'Target.getTargets',
])

export interface ChainKind {
  /** 'action': a click, typing, a submit, anything done as the user. */
  kind: 'read' | 'action'
  /** The call that decided it, e.g. `input.click`. */
  name: string
  /** The chain opens a page (`pages.newPage`): its id is the script's own. */
  opensPage: boolean
  /** The chain closes one of the script's own pages. */
  closesPage?: number
}

/**
 * Sorts one `browser...` chain before it runs. Anything not known to be a
 * read is an action (a new SDK method counts as one until listed here).
 * Closing a page this script opened is a read: load, read, close.
 */
export function classifyChain(
  steps: readonly Step[],
  ownPages: ReadonlySet<number> = new Set(),
): ChainKind {
  const path: string[] = []
  let name = ''
  let closesPage: number | undefined
  for (const step of steps) {
    if ('get' in step) {
      path.push(step.get)
      continue
    }
    name = path.join('.')
    const args = step.call
    let read = READ_CALLS.has(name)
    if (name === 'pages.close') {
      read = typeof args[0] === 'number' && ownPages.has(args[0])
      if (read) closesPage = args[0] as number
    } else if (name === 'cdp' || name === 'cdpJson') {
      read = CDP_READ_METHODS.has(String(args[0]))
    } else if (name === 'cdpJsonForPage') {
      read = CDP_READ_METHODS.has(String(args[1]))
    } else if (name.startsWith('protocol.')) {
      read = CDP_READ_METHODS.has(name.slice('protocol.'.length))
    }
    if (!read) return { kind: 'action', name, opensPage: false }
  }
  return {
    kind: 'read',
    name,
    opensPage: name === 'pages.newPage',
    ...(closesPage !== undefined && { closesPage }),
  }
}

/** Pages a script may have open at once (tabs never blast open). */
export const MAX_OPEN_PAGES = 5

function readOnlyText(name: string): string {
  return `run is read-only: ${name} was not run. Clicks, typing, keys, submits and scrolling go through the act tool, one per turn, after you look at the page. Use run to read, scrape and compute.`
}

function pageCapText(): string {
  return `run keeps at most ${MAX_OPEN_PAGES} of its own pages open at once: close one (browser.pages.close(id)) before opening the next.`
}

let quickjsModule: Promise<QuickJSWASMModule> | undefined
function loadQuickJS(): Promise<QuickJSWASMModule> {
  quickjsModule ??= newQuickJSWASMModuleFromVariant(variant)
  return quickjsModule
}

// The sandbox side: `browser` as a chain proxy, `console` into the log sink.
const PRELUDE = `
const __chain = (steps) => new Proxy(function () {}, {
  get(_t, key) {
    if (key === 'then') {
      const p = __exec(JSON.stringify(steps)).then((s) => JSON.parse(s).v)
      return p.then.bind(p)
    }
    if (typeof key === 'symbol') return undefined
    return __chain([...steps, { get: key }])
  },
  apply(_t, _self, args) {
    return __chain([...steps, { call: args }])
  },
})
const __text = (part) => {
  if (typeof part === 'string') return part
  try { return JSON.stringify(part) } catch (e) { return String(part) }
}
const __sink = (level) => (...parts) => __log(level + parts.map(__text).join(' '))
globalThis.browser = __chain([])
globalThis.console = {
  log: __sink(''), info: __sink(''), debug: __sink(''),
  warn: __sink('warn: '), error: __sink('error: '),
}
`

/** Replays one chain on the real session. */
async function replay(root: unknown, steps: Step[]): Promise<unknown> {
  let target: unknown = root
  let self: unknown
  for (const step of steps) {
    if ('get' in step) {
      if (BLOCKED_KEYS.has(step.get)) {
        throw new Error(`browser: "${step.get}" is not available in run`)
      }
      if (target === null || target === undefined) {
        throw new Error(`browser: cannot read "${step.get}" of ${target}`)
      }
      self = target
      target = (target as Record<string, unknown>)[step.get]
      if (target === Function || target === Object) {
        throw new Error(`browser: "${step.get}" is not available in run`)
      }
    } else {
      if (typeof target !== 'function') {
        throw new Error('browser: not a function')
      }
      target = await (target as (...a: unknown[]) => unknown).apply(
        self,
        step.call,
      )
      self = undefined
    }
  }
  return await target
}

/**
 * What a chain's value is when it is not data: a class instance or a proxy
 * of the SDK (`browser.pages`, `browser.observe(id)`, `browser.protocol`), by
 * its class name. Undefined for data: primitives, arrays, plain objects,
 * dates, maps, sets, errors and byte arrays.
 */
export function sdkObjectName(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  if (types.isProxy(value)) return 'SDK object'
  if (
    Array.isArray(value) ||
    value instanceof Date ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof Error ||
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer
  ) {
    return undefined
  }
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) return undefined
  const ctor = Object.getOwnPropertyDescriptor(proto, 'constructor')?.value
  return typeof ctor === 'function' && ctor.name ? ctor.name : 'SDK object'
}

/**
 * A host value as plain data, walked by hand. A value's own toJSON is never
 * called and an SDK object inside a result is never walked: it becomes its
 * name in brackets. (JSON.stringify of a value holding the CDP client
 * read `toJSON` on its 64 generated domains, each sent a broken command, and
 * the 64 timeouts ended the server.)
 */
export function toPlainData(
  value: unknown,
  ancestors = new Set<object>(),
): unknown {
  switch (typeof value) {
    case 'bigint':
      return value.toString()
    case 'number':
      return Number.isFinite(value) ? value : null
    case 'string':
    case 'boolean':
      return value
    case 'object':
      break
    default:
      return undefined
  }
  if (value === null) return null
  if (ancestors.has(value)) return '[Circular]'
  const sdk = sdkObjectName(value)
  if (sdk) return `[${sdk}]`
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  if (value instanceof Error) return `${value.name}: ${value.message}`
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return `[${value.constructor.name}, ${value.byteLength} bytes]`
  }
  ancestors.add(value)
  try {
    if (Array.isArray(value) || value instanceof Set) {
      return [...value].map((item) => toPlainData(item, ancestors) ?? null)
    }
    const out: Record<string, unknown> = {}
    const entries: Iterable<[unknown, unknown]> =
      value instanceof Map ? value.entries() : Object.entries(value)
    for (const [key, item] of entries) {
      const plain = toPlainData(item, ancestors)
      if (plain !== undefined) out[String(key)] = plain
    }
    return out
  } finally {
    ancestors.delete(value)
  }
}

function jsonText(value: unknown): string {
  return JSON.stringify({ v: toPlainData(value) ?? null })
}

/** A chain as the script wrote it, for messages: `browser.observe(…).snapshot`. */
function chainText(steps: readonly Step[]): string {
  return `browser${steps.map((step) => ('get' in step ? `.${step.get}` : '(…)')).join('')}`
}

function notDataText(steps: readonly Step[], name: string): string {
  return `${chainText(steps)} is an SDK object (${name}), not data. Call one of its methods in the same expression and use what it returns, e.g. await browser.pages.list() or await browser.observe(pageId).snapshot().`
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function pump(vm: QuickJSContext): void {
  if (!vm.alive) return
  const r = vm.runtime.executePendingJobs()
  if (r.error) r.error.dispose()
}

/**
 * Runs `code` (an async function body: top-level await, `return` a value)
 * with `browser` = the session's SDK. Never throws: failures come back as
 * { ok: false, error }.
 */
export interface SandboxOptions {
  /**
   * Whether the script may open this address (nav.goto, pages.newPage): a
   * refusal text, or undefined to go. Sumo's assistant opens only the user's
   * sites from a script; another site goes through navigate, which asks.
   */
  openUrlCheck?: (url: string) => string | undefined
}

/** The address a `nav(id).goto(url)` or `pages.newPage(url)` chain opens. */
export function chainOpenUrl(
  steps: readonly Step[],
  chain: ChainKind,
): string | undefined {
  if (chain.name !== 'nav.goto' && chain.name !== 'pages.newPage') {
    return undefined
  }
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i]
    if (step && 'call' in step) {
      const url = step.call[0]
      return typeof url === 'string' ? url : 'about:blank'
    }
  }
  return undefined
}

export async function runSandboxed(
  code: string,
  browser: unknown,
  timeoutMs: number,
  options: SandboxOptions = {},
): Promise<SandboxOutcome> {
  const logs: string[] = []
  const QuickJS = await loadQuickJS()
  const rt = QuickJS.newRuntime()
  rt.setMemoryLimit(MEMORY_LIMIT_BYTES)
  rt.setMaxStackSize(STACK_LIMIT_BYTES)
  const deadline = Date.now() + timeoutMs
  rt.setInterruptHandler(shouldInterruptAfterDeadline(deadline))
  // QuickJS stops a script at the deadline with a bare "interrupted" (a busy
  // loop, or setup on a loaded box): report it as the time limit it is.
  const exceeded = () => new Error(`run exceeded ${timeoutMs}ms`)
  const limited = (error: Error) =>
    /\binterrupted\b/.test(error.message) && Date.now() >= deadline
      ? exceeded()
      : error
  const vm = rt.newContext()
  // Host calls still waiting: disposed before the runtime is freed, or a
  // script that timed out on a hung call would leave live objects behind.
  const pending = new Set<QuickJSDeferredPromise>()
  // The pages this script opened and still has open, and opens in flight.
  const ownPages = new Set<number>()
  let opening = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    let finish: (r: { text?: string; error?: string }) => void = () => {}
    const done = new Promise<{ text?: string; error?: string }>((resolve) => {
      finish = resolve
    })
    const exec = vm.newFunction('__exec', (stepsHandle) => {
      const deferred = vm.newPromise()
      pending.add(deferred)
      const settle = (ok: boolean, text: string) => {
        if (!vm.alive || !pending.has(deferred)) return
        pending.delete(deferred)
        const h = ok ? vm.newString(text) : vm.newError(text)
        if (ok) deferred.resolve(h)
        else deferred.reject(h)
        h.dispose()
        deferred.dispose()
        pump(vm)
      }
      let steps: Step[] | undefined
      try {
        steps = JSON.parse(vm.getString(stepsHandle)) as Step[]
      } catch (err) {
        queueMicrotask(() => settle(false, errorText(err)))
      }
      const chain = steps ? classifyChain(steps, ownPages) : undefined
      const blockedStep = steps?.find(
        (step): step is { get: string } =>
          'get' in step && BLOCKED_KEYS.has(step.get),
      )
      let refusal: string | undefined
      if (blockedStep) {
        refusal = `browser: "${blockedStep.get}" is not available in run`
      } else if (chain?.kind === 'action') refusal = readOnlyText(chain.name)
      else if (chain?.opensPage && ownPages.size + opening >= MAX_OPEN_PAGES) {
        refusal = pageCapText()
      }
      const openUrl = steps && chain ? chainOpenUrl(steps, chain) : undefined
      if (refusal === undefined && openUrl !== undefined) {
        refusal = options.openUrlCheck?.(openUrl)
      }
      if (steps && chain && refusal !== undefined) {
        const refused = refusal
        queueMicrotask(() => settle(false, refused))
      } else if (steps && chain) {
        if (chain.opensPage) opening += 1
        replay(browser, steps).then(
          (value) => {
            if (chain.opensPage) {
              opening -= 1
              if (typeof value === 'number') ownPages.add(value)
            }
            if (chain.closesPage !== undefined) {
              ownPages.delete(chain.closesPage)
            }
            const sdk = sdkObjectName(value)
            if (sdk) settle(false, notDataText(steps, sdk))
            else settle(true, jsonText(value))
          },
          (err) => {
            if (chain.opensPage) opening -= 1
            settle(false, errorText(err))
          },
        )
      }
      return deferred.handle
    })
    vm.setProp(vm.global, '__exec', exec)
    exec.dispose()
    const log = vm.newFunction('__log', (lineHandle) => {
      logs.push(vm.getString(lineHandle))
    })
    vm.setProp(vm.global, '__log', log)
    log.dispose()
    const doneFn = vm.newFunction('__done', (textHandle, errorHandle) => {
      const error =
        errorHandle && vm.typeof(errorHandle) === 'string'
          ? vm.getString(errorHandle)
          : undefined
      finish(
        error !== undefined ? { error } : { text: vm.getString(textHandle) },
      )
    })
    vm.setProp(vm.global, '__done', doneFn)
    doneFn.dispose()
    vm.unwrapResult(vm.evalCode(PRELUDE, 'prelude.js')).dispose()

    const wrapped = `(async () => {"use strict";\n${code}\n})().then(
  (v) => {
    let text
    const seen = new WeakSet()
    const safe = (_k, x) => {
      if (typeof x === 'bigint') return x.toString()
      if (typeof x === 'object' && x !== null) {
        if (seen.has(x)) return '[Circular]'
        seen.add(x)
      }
      return x
    }
    try { text = JSON.stringify({ v: v === undefined ? null : v }, safe) }
    catch (e) { text = JSON.stringify({ v: String(v) }) }
    __done(text)
  },
  (e) => __done('', e && e.message !== undefined
    ? (e.name && e.name !== 'Error' ? e.name + ': ' + e.message : e.message)
    : String(e)),
)`
    const started = vm.evalCode(wrapped, 'run.js')
    if (started.error) {
      const err = vm.dump(started.error)
      started.error.dispose()
      return { ok: false, value: undefined, logs, error: limited(toError(err)) }
    }
    started.value.dispose()
    pump(vm)
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs)
    })
    const result = await Promise.race([done, timeout])
    if (result === 'timeout') {
      return {
        ok: false,
        value: undefined,
        logs,
        error: exceeded(),
      }
    }
    if (result.error !== undefined) {
      return {
        ok: false,
        value: undefined,
        logs,
        error: limited(new Error(result.error)),
      }
    }
    return {
      ok: true,
      value: (JSON.parse(result.text ?? '{"v":null}') as { v: unknown }).v,
      logs,
    }
  } catch (err) {
    return {
      ok: false,
      value: undefined,
      logs,
      error: limited(err instanceof Error ? err : new Error(String(err))),
    }
  } finally {
    if (timer) clearTimeout(timer)
    for (const deferred of pending) deferred.dispose()
    pending.clear()
    try {
      vm.dispose()
      rt.dispose()
    } catch {
      // A runtime that could not be freed cleanly may leave the module in a
      // bad state: the next run loads a fresh one.
      quickjsModule = undefined
    }
  }
}

function toError(dumped: unknown): Error {
  if (dumped && typeof dumped === 'object' && 'message' in dumped) {
    const d = dumped as { name?: string; message?: string }
    return new Error(d.name ? `${d.name}: ${d.message}` : String(d.message))
  }
  return new Error(String(dumped))
}
