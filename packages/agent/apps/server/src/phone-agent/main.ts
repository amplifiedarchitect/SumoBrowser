/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Sumo's agent on the phone itself ("Connect Cloud Agent"): the desktop's own chat service,
 * consent rules, browser tools and prompt, run by Node inside the phone app for a person whose
 * model is a cloud provider. No PC and no port: the app writes its requests to stdin and reads the
 * answers on stderr (bridge.ts), and the agent drives the phone's browser through its private
 * DevTools socket (devtools.ts). The app sends the chosen provider, key included, with each chat;
 * nothing here writes a key to disk.
 *
 * Environment: SUMO_DIR, the app's private folder for History and the log. Settings that the app
 * changes while the agent runs (saved sign-ins) come as requests to /phone/*.
 */
import '../lib/polyfill'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PhoneCdpBackend } from '@sumo/browser-core/backends/phone-cdp'
import { Browser } from '@sumo/browser-core/browser'
import { type Context, Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { toChatError } from '../agent/chat-error'
import { HttpAgentError } from '../agent/errors'
import { createChatRoutes } from '../api/routes/chat'
import { createConversationRoutes } from '../api/routes/conversations'
import { createMcpRoutes } from '../api/routes/mcp'
import { createOAuthRoutes } from '../api/routes/oauth'
import { createProviderRoutes } from '../api/routes/provider'
import { ConsentBroker } from '../api/services/consent/broker'
import { ConversationRuns } from '../api/services/conversation-runs'
import { KlavisService } from '../api/services/klavis'
import { BrowserMcpModule } from '../api/services/mcp/browser-mcp-module'
import { ServerActivity } from '../api/services/server-activity'
import type { Env } from '../api/types'
import { SUMO_APP_ORIGIN } from '../api/utils/cors'
import type { StoredOAuthTokens } from '../lib/clients/oauth/token-manager'
import { initializeDb } from '../lib/db'
import { logger } from '../lib/logger'
import { ensureSumoDir, getDbPath, getSumoDir } from '../lib/sumo-dir'
import { VERSION } from '../version'
import { type BridgeRequest, sendEvent, serveBridge } from './bridge'
import { codePage, type DeviceCode, typeCode } from './code-page'
import { findDevtools, useDevtoolsSocket } from './devtools'
import { initializePhoneOAuth, PhoneTokenStore } from './oauth'
import { watchSignIn } from './signin-watch'

/** The name this phone's own chats are stored under. */
const THIS_PHONE = 'this-phone'
/** Never opened: the address the agent's own tool calls name (see ownCalls). */
const OWN_ORIGIN = 'http://127.0.0.1:1'

/** Every request here comes from the app itself: it counts as the PC's own. */
const env = {
  server: { requestIP: () => ({ address: '127.0.0.1' }) },
} as unknown as Env['Bindings']

function buildApp(browser: Browser) {
  const activity = new ServerActivity()
  const klavis = new KlavisService({ sumoId: THIS_PHONE, enabled: false })
  const conversationRuns = new ConversationRuns({ activity })
  const consent = new ConsentBroker()
  const browserMcp = new BrowserMcpModule({
    version: VERSION,
    browserSession: browser.session,
    conversationRuns,
    klavis,
    activity,
    consent,
  })
  const tokens = new PhoneTokenStore((provider, saved) =>
    sendEvent('tokens', { provider, tokens: saved }),
  )
  const tokenManager = initializePhoneOAuth(tokens, THIS_PHONE)
  // The app keeps the providers and sends the chosen one with each chat.
  const noStoredProvider = {
    get: async () => null,
    getDefault: async () => null,
  }

  const app = new Hono<Env>()
    .route('/mcp', createMcpRoutes({ browserMcp }))
    .route(
      '/agent/chat',
      createChatRoutes({
        browser,
        browserMcp,
        sumoId: THIS_PHONE,
        klavis,
        serverPort: 1,
        activity,
        conversationRuns,
        consent,
        providerStore: noStoredProvider,
        onDevice: THIS_PHONE,
      }),
    )
    .route('/agent/conversations', createConversationRoutes())
    .route(
      '/agent/test-provider',
      createProviderRoutes({
        sumoId: THIS_PHONE,
        store: { getWithCredentials: async () => null },
      }),
    )
    // ChatGPT's sign-in ends at an address on the person's own device (signin-watch.ts).
    .use('/agent/oauth/:provider/start', async (c, next) => {
      await next()
      if (c.res.status === 302) watchSignIn(browser, tokenManager)
      if (c.res.status !== 200) return
      // GitHub's asks for a code on its page (code-page.ts).
      const asked = (await c.res.json()) as DeviceCode
      const provider = c.req.param('provider')
      typeCode(browser, asked, () => tokenManager.getTokens(provider) !== null)
      const verificationUri = codePage(asked.verificationUri)
      c.res = Response.json({ ...asked, verificationUri })
    })
    .route('/agent/oauth', createOAuthRoutes({ tokenManager }))
    // The sign-ins the app kept (Android Keystore) from before; null signs one out.
    .post('/phone/tokens', async (c) => {
      const body = await c.req.json<{
        provider: string
        tokens: StoredOAuthTokens | null
      }>()
      tokens.seed(body.provider, body.tokens)
      return c.json({ ok: true })
    })
    // The app already forgot this sign-in: with what it had, the provider ends it too.
    .post('/phone/sign-out', async (c) => {
      const body = await c.req.json<{
        provider: string
        tokens: StoredOAuthTokens
      }>()
      tokens.seed(body.provider, body.tokens)
      await tokenManager.signOut(body.provider)
      return c.json({ ok: true })
    })
  app.onError(answerError)
  return app
}

/** The same words the desktop's server answers a failure with (api/server.ts). */
function answerError(error: Error, c: Context<Env>): Response {
  if (error instanceof HttpAgentError) {
    logger.warn('Agent error', { name: error.name, message: error.message })
    return c.json(error.toJSON(), error.statusCode as ContentfulStatusCode)
  }
  logger.error('Unhandled error', {
    message: error.message,
    stack: error.stack,
  })
  const chatError = toChatError(error)
  return c.json({ error: { ...chatError, name: 'InternalServerError' } }, 500)
}

/** The desktop agent reaches its browser tools over HTTP; here that call stays in the process. */
function ownCalls(app: ReturnType<typeof buildApp>): void {
  const outside = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.href
          : input
    if (!url.startsWith(`${OWN_ORIGIN}/`)) return outside(input, init)
    const request = new Request(input, init)
    request.headers.set('host', '127.0.0.1')
    return app.fetch(request, env)
  }) as typeof fetch
}

/** One request of the app's, as the desktop's own panel would send it. */
function toRequest(message: BridgeRequest, signal: AbortSignal): Request {
  return new Request(`${OWN_ORIGIN}${message.path}`, {
    method: message.method,
    body: message.body,
    signal,
    headers: {
      host: '127.0.0.1',
      origin: SUMO_APP_ORIGIN,
      ...(message.body !== undefined && { 'content-type': 'application/json' }),
    },
  })
}

async function start(): Promise<void> {
  await ensureSumoDir()
  logger.setLogFile(getSumoDir())
  // The database's migrations are beside this bundle (scripts/build/phone-agent.ts).
  initializeDb({
    dbPath: getDbPath(),
    resourcesDir: dirname(fileURLToPath(import.meta.url)),
  })
  const { socketPath, browserPath } = await findDevtools()
  useDevtoolsSocket(socketPath)
  const cdp = new PhoneCdpBackend({ port: 1, browserPath })
  await cdp.connect()
  const app = buildApp(new Browser(cdp))
  ownCalls(app)
  serveBridge(
    async (message, signal) => app.fetch(toRequest(message, signal), env),
    () => process.exit(0),
  )
  sendEvent('ready', { version: VERSION })
}

// As on the desktop (index.ts): a promise nobody awaited is logged, never the agent's end.
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', {
    error: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  })
})

start().catch((error) => {
  sendEvent('failed', {
    error: error instanceof Error ? error.message : String(error),
  })
  process.exit(1)
})
