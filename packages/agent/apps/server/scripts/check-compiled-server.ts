#!/usr/bin/env bun
/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Uses the compiled agent server as Sumo and a paired phone do. The unit tests run the source; the
 * compile step can break a correct source, so the program that ships is started and checked here.
 *
 *   bun apps/server/scripts/check-compiled-server.ts <sumo_server> <expected version> [an update's folder]
 *
 * With the third, the program runs an update's code (<folder>/resources/server.code.gz), as after an update.
 *
 * The browser and the model are stand-ins on 127.0.0.1, the home folder is a new one. Checked: chats
 * with a tool step, History, a phone's own chats, tasks and their runs, providers, agents, and every
 * GET route. An answer of 500 or an internal error in the log fails it. Exits 1 on any FAIL.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Hono } from 'hono'
import { createApiRoutes } from '../src/api/routes'
import { KlavisService } from '../src/api/services/klavis'
import type { Env } from '../src/api/types'
import { SUMO_APP_ORIGIN } from '../src/api/utils/cors'

const [program, version, update] = process.argv.slice(2)
if (!program || !version) {
  console.error(
    'usage: check-compiled-server.ts <sumo_server> <version> [update]',
  )
  process.exit(2)
}

const KEY = 'ab'.repeat(32)
const ANSWER = 'The compiled server answers.'
const REQUEST_MS = 20_000
/** What a build fault looks like in the log, whatever level it was logged at. */
const INTERNAL =
  /Unhandled Error|is not a function|must be a function|is not a constructor|is not defined|is not iterable|Failed to persist|Cannot find (module|package)/

let failures = 0
function check(name: string, ok: boolean, detail = ''): void {
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `: ${detail}`}`,
  )
  if (!ok) failures++
}

// --- the stand-ins ----------------------------------------------------------

const browser = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request, server) {
    if (request.headers.get('upgrade')) {
      return server.upgrade(request)
        ? undefined
        : new Response('no', { status: 400 })
    }
    return new URL(request.url).pathname === '/json/version'
      ? Response.json({
          Browser: 'Chrome/160.0.0.0',
          webSocketDebuggerUrl: `ws://127.0.0.1:${server.port}/devtools/browser/x`,
        })
      : Response.json([])
  },
  websocket: {
    message(socket, message) {
      const { id, sessionId } = JSON.parse(String(message))
      const result = { targetInfos: [], tabs: [], windows: [], groups: [] }
      socket.send(JSON.stringify({ id, sessionId, result }))
    },
  },
})

/** Calls one tool when a message says so, then answers. */
let toolResults = 0
const model = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    if (request.method !== 'POST') {
      return Response.json({ object: 'list', data: [{ id: 'stand-in' }] })
    }
    const body = (await request.json()) as {
      stream?: boolean
      tools?: { function: { name: string } }[]
      messages: { role: string; content: unknown }[]
    }
    const last = body.messages.at(-1)
    if (last?.role === 'tool') toolResults++
    const useTool =
      last?.role === 'user' &&
      JSON.stringify(last.content).includes('list the folder') &&
      body.tools?.some((tool) => tool.function.name === 'filesystem_ls')
    const message = useTool
      ? {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: 'call_1',
              type: 'function',
              function: { name: 'filesystem_ls', arguments: '{}' },
            },
          ],
        }
      : { role: 'assistant', content: ANSWER }
    const finish_reason = useTool ? 'tool_calls' : 'stop'
    const head = { id: 'c1', created: 1, model: 'stand-in' }
    const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
    if (!body.stream) {
      return Response.json({
        ...head,
        object: 'chat.completion',
        choices: [{ index: 0, message, finish_reason }],
        usage,
      })
    }
    const chunk = (choice: object, rest = {}) =>
      `data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', choices: [{ index: 0, ...choice }], ...rest })}\n\n`
    return new Response(
      chunk({ delta: message, finish_reason: null }) +
        chunk({ delta: {}, finish_reason }, { usage }) +
        'data: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    )
  },
})

// --- the program ------------------------------------------------------------

const home = mkdtempSync(join(tmpdir(), 'sumo-compiled-'))
const work = join(home, 'work')
mkdirSync(work)
writeFileSync(join(work, 'notes.txt'), 'hello\n')
const free = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: () => new Response(),
})
const port = free.port
await free.stop(true)
const configPath = join(home, 'config.json')
writeFileSync(
  configPath,
  JSON.stringify({
    ports: { server: port, cdp: browser.port },
    directories: {
      resources: update
        ? join(update, 'resources')
        : resolve(dirname(program), '..'),
      execution: home,
    },
    instance: {},
  }),
)

const env: Record<string, string | undefined> = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: join(home, '.config'),
  SUMO_DIR: join(home, '.sumo'),
  SUMO_LAUNCH_KEY: KEY,
}
// This check's own settings never reach the program.
for (const name of ['NODE_ENV', 'BUN_BE_BUN', 'SUMO_USE_MOCK_LLM']) {
  delete env[name]
}

const command = update
  ? [program, `--code=${join(update, 'resources', 'server.code.gz')}`]
  : [program]
const shown = Bun.spawnSync([...command, '--version'], {
  env,
  windowsHide: true,
})
const reported = shown.stdout.toString().trim()
check('the program names its version', reported === version, reported)

const server = Bun.spawn([...command, '--config', configPath], {
  env,
  stdout: 'pipe',
  stderr: 'pipe',
  windowsHide: true,
})
let log = ''
async function keep(stream: ReadableStream<Uint8Array>): Promise<void> {
  const decoder = new TextDecoder()
  for await (const part of stream) log += decoder.decode(part)
}
const reading = Promise.all([keep(server.stdout), keep(server.stderr)])

interface Answer {
  status: number
  text: string
  // biome-ignore lint/suspicious/noExplicitAny: each check reads its own shape
  json: any
}

async function ask(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  ms = REQUEST_MS,
): Promise<Answer> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        'X-Sumo-Key': KEY,
        Origin: SUMO_APP_ORIGIN,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(ms),
    })
    const text = await response.text()
    let json: unknown = null
    try {
      json = JSON.parse(text)
    } catch {
      // Not JSON: a stream or a page.
    }
    return { status: response.status, text, json }
  } catch (error) {
    return { status: 0, text: String(error), json: null }
  }
}

const short = (answer: Answer) =>
  `${answer.status} ${answer.text.replace(/\s+/g, ' ').slice(0, 220)}`

async function run(): Promise<void> {
  let health: Answer = { status: 0, text: 'no answer', json: null }
  for (let i = 0; i < 60 && server.exitCode === null; i++) {
    health = await ask('GET', '/health', undefined, {}, 1000)
    if (health.status === 200) break
    await Bun.sleep(300)
  }
  check('it starts and answers', health.status === 200, short(health))
  if (health.status !== 200) return

  // Providers: the model every chat below uses.
  const provider = {
    type: 'openai-compatible',
    name: 'Stand-in',
    baseUrl: `http://127.0.0.1:${model.port}/v1`,
    modelId: 'stand-in',
    contextWindow: 32_000,
    apiKey: 'not-a-key',
  }
  const saved = await ask('PUT', '/providers/p1', provider)
  check('a provider is saved', saved.status === 200, short(saved))
  const chosen = await ask('PUT', '/providers/default', { providerId: 'p1' })
  check('and selected', chosen.json?.provider?.id === 'p1', short(chosen))
  const providers = await ask('GET', '/providers')
  check('and listed', providers.json?.providers?.length >= 1, short(providers))

  // A chat, its next turn, and History.
  const id = crypto.randomUUID()
  const first = await ask('POST', '/chat', {
    conversationId: id,
    message: 'Please list the folder',
    userWorkingDir: work,
    consentMode: 'auto',
  })
  check('a chat answers', first.text.includes(ANSWER), short(first))
  check('its tool step ran', toolResults >= 1, short(first))
  const second = await ask('POST', '/chat', {
    conversationId: id,
    message: 'And again',
  })
  check('its next turn answers', second.text.includes(ANSWER), short(second))
  const history = await ask('GET', '/conversations')
  const row = history.json?.conversations?.find(
    (entry: { id: string }) => entry.id === id,
  )
  check('History lists it by name', !!row?.title, short(history))
  const opened = await ask('GET', `/conversations/${id}`)
  check(
    'History opens it whole',
    opened.json?.conversation?.messages?.length === 4,
    short(opened),
  )
  const imported = await ask('PUT', `/conversations/${crypto.randomUUID()}`, {
    messages: [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'Older chat' }] },
    ],
  })
  check('an older chat is imported', imported.json?.imported, short(imported))

  // A paired phone, as SumoLink names it: its own chats, and only those.
  const phone = (device: string) => ({
    'X-Sumo-Phone-Cdp': String(browser.port),
    'X-Sumo-Phone-Device': device,
  })
  const phoneId = crypto.randomUUID()
  const phoneChat = await ask(
    'POST',
    '/chat',
    { conversationId: phoneId, message: 'Hello from the phone' },
    phone('phone-a'),
  )
  check(
    "a phone's chat answers",
    phoneChat.text.includes(ANSWER),
    short(phoneChat),
  )
  const ids = (answer: Answer) =>
    answer.json?.conversations?.map((entry: { id: string }) => entry.id).join()
  const own = await ask('GET', '/conversations', undefined, phone('phone-a'))
  check("the phone's History lists it alone", ids(own) === phoneId, short(own))
  const other = await ask('GET', '/conversations', undefined, phone('phone-b'))
  check('another phone sees none', ids(other) === '', short(other))

  // Tasks, their runs, and the phone's side of them.
  const jobId = crypto.randomUUID()
  const job = await ask('PUT', `/scheduled-jobs/${jobId}`, {
    name: 'Daily check',
    query: 'Say hello',
    scheduleType: 'daily',
    scheduleTime: '09:00',
  })
  check('a task is saved', job.status === 200, short(job))
  const finished = await ask(
    'PUT',
    `/scheduled-job-runs/${crypto.randomUUID()}`,
    {
      jobId,
      status: 'completed',
      startedAt: Date.now() - 1000,
      completedAt: Date.now(),
      result: ANSWER,
      finalResult: ANSWER,
    },
  )
  check('its run is saved', finished.status === 200, short(finished))
  const jobs = await ask('GET', '/scheduled-jobs')
  check('tasks are listed', jobs.json?.jobs?.length === 1, short(jobs))
  const runs = await ask('GET', '/scheduled-job-runs')
  check('runs are listed', runs.text.includes(jobId), short(runs))
  const inbox = await ask(
    'GET',
    '/schedules/inbox',
    undefined,
    phone('phone-a'),
  )
  check(
    'the phone sees the task',
    inbox.text.includes('Daily check'),
    short(inbox),
  )
  const proposal = await ask(
    'POST',
    '/schedules/proposals',
    {
      name: 'From the phone',
      query: 'Say hi',
      scheduleType: 'daily',
      scheduleTime: '10:00',
    },
    phone('phone-a'),
  )
  check('the phone proposes a task', proposal.status === 201, short(proposal))
  const gone = await ask(
    'DELETE',
    `/schedules/tasks/${jobId}`,
    undefined,
    phone('phone-a'),
  )
  check('the phone deletes the task', gone.status === 200, short(gone))

  // Every GET route, from the source's own table: none may fail inside.
  const table = createApiRoutes({
    agentRoutes: new Hono<Env>(),
    config: {
      port,
      version,
      browser: { isCdpConnected: () => false },
      browserSession: {},
      executionDir: home,
      resourcesDir: home,
      aiSdkDevtoolsEnabled: false,
    } as never,
    klavis: new KlavisService({ sumoId: null }),
    onShutdown: () => {},
    tokenManager: null,
  }).routes
  const paths = [
    ...new Set(
      table
        .filter((route) => route.method === 'GET' && !route.path.includes('*'))
        // Switched off in Sumo: its routes answer 500 "not configured" by design.
        .filter((route) => !route.path.startsWith('/klavis/'))
        .map((route) => route.path.replace(/:\w+(\{[^}]*\})?/g, id)),
    ),
    '/agents',
  ]
  const broken: string[] = []
  await Promise.all(
    paths.map(async (path) => {
      const answer = await ask('GET', path, undefined, {}, 8000)
      if (answer.status === 500 || INTERNAL.test(answer.text)) {
        broken.push(`${path} ${short(answer)}`)
      }
    }),
  )
  check(
    `none of the ${paths.length} GET routes fails inside`,
    paths.length > 25 && broken.length === 0,
    broken.join(' | ') || `${paths.length} routes`,
  )

  const deleted = await ask('DELETE', `/conversations/${id}`)
  const after = await ask('GET', '/conversations')
  check(
    'a deleted chat leaves History',
    deleted.status === 200 && !after.text.includes(id),
    short(after),
  )
  check('it is still running', server.exitCode === null)
}

await run()
server.kill()
await Promise.race([reading, Bun.sleep(3000)])
const errors = log.split('\n').filter((line) => INTERNAL.test(line))
check(
  'no internal error in its log',
  errors.length === 0,
  errors[0]?.slice(0, 400),
)
if (failures > 0) console.log(`log:\n${log.slice(-3000)}`)
console.log(
  failures === 0
    ? 'compiled server: all pass'
    : `compiled server: ${failures} FAILED`,
)
process.exit(failures === 0 ? 0 : 1)
