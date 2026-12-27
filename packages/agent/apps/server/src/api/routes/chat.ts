import { zValidator } from '@hono/zod-validator'
import type { Browser } from '@sumo/browser-core/browser'
import type { ConversationPanelAssignments } from '@sumo/shared/schemas/conversation-panels'
import { createUIMessageStreamResponse } from 'ai'
import { type Context, Hono } from 'hono'
import { z } from 'zod'
import { SessionStore } from '../../agent/session-store'
import type { AcpAgentRuntime } from '../../lib/agents/acp/acp-agent-runtime'
import { SERVER_CREDENTIALED_PROVIDERS } from '../../lib/clients/llm/config'
import {
  type ConversationStore,
  DbConversationStore,
} from '../../lib/conversations/conversation-store'
import { logger } from '../../lib/logger'
import { phoneWorkingDir } from '../../lib/phone-folder'
import { dbProviderStore } from '../../lib/providers/provider-store'
import { Sentry } from '../../lib/sentry'
import {
  type ChatProviderLookup,
  hydrateChatProvider,
} from '../services/chat-provider-config'
import { ChatService } from '../services/chat-service'
import type { ConsentBroker } from '../services/consent/broker'
import {
  ConversationRunNotFoundError,
  type ConversationRuns,
} from '../services/conversation-runs'
import type { KlavisService } from '../services/klavis'
import type { BrowserMcpModule } from '../services/mcp/browser-mcp-module'
import {
  PHONE_MODEL_HEADER,
  PhoneBrowsers,
  type PhoneCaller,
  phoneCallerOf,
  phoneChatRequest,
  phoneProviderId,
} from '../services/phone-link'
import type { ServerActivity } from '../services/server-activity'
import {
  type AcpChatRequest,
  type ChatRequest,
  ChatRequestSchema,
  type Env,
  type HydratedChatRequest,
  type SumoChatRequest,
} from '../types'
import { SUMO_APP_ORIGIN } from '../utils/cors'
import { isTrustedAppRequest } from '../utils/request-auth'
import { isLocalhostRequest } from '../utils/security'
import { ConversationIdParamSchema } from '../utils/validation'

interface ChatRouteDeps {
  browser: Browser
  browserMcp: BrowserMcpModule
  sumoId?: string
  klavis?: KlavisService
  aiSdkDevtoolsEnabled?: boolean
  serverPort: number
  resourcesDir?: string | null
  activity?: ServerActivity
  acpRuntime?: AcpAgentRuntime
  conversationRuns?: ConversationRuns
  /** Sumo: steps waiting for the user's OK, answered from the chat panel. */
  consent?: ConsentBroker
  /** Injectable so the hydration path is testable without a database. */
  providerStore?: ChatProviderLookup
  /** SumoLink: the paired phones' browsers (services/phone-link.ts). */
  phoneBrowsers?: Pick<PhoneBrowsers, 'get'>
  /** Which phone a stored chat came from; injectable for tests. */
  conversationStore?: Pick<ConversationStore, 'get'>
  /**
   * This server runs on a phone and drives that phone's own browser (phone-agent/main.ts): its
   * chats are the phone's, as a paired phone's are on the PC.
   */
  onDevice?: string
  /** The stored model providers, to find the one picked for SumoLink. */
  listProviders?: () => Promise<{ id: string; baseUrl?: string | null }[]>
}

/**
 * The one place a route reads provider credentials.
 *
 * The store's ordinary reads return a projection without them, so building an
 * outbound model request has to ask for them by name. Anything else that
 * reaches for this lookup is doing something it should not.
 */
const ConsentAnswerSchema = z.object({
  choice: z.enum(['once', 'task', 'deny']),
})

const LinkedTabsSchema = z.object({
  tabIds: z.array(z.number().int()).max(500),
  /** The panel's tabs before this change; without them, tabIds replaces every link. */
  was: z.array(z.number().int()).max(500).optional(),
})

const ConsentModeSchema = z.object({
  mode: z.enum(['manual', 'auto', 'social']),
})

/**
 * Stricter than isTrustedAppRequest (any extension or local page): only
 * Sumo's own extension answers a card or switches the assistant to Auto.
 */
function isSumoAppRequest(c: Context<Env>): boolean {
  return isLocalhostRequest(c) && c.req.header('origin') === SUMO_APP_ORIGIN
}

const credentialedProviderLookup: ChatProviderLookup = {
  get: (id) => dbProviderStore.getWithCredentials(id),
  getDefault: () => dbProviderStore.getDefaultWithCredentials(),
}

// /chat deliberately exposes a plain Hono type. Its AI SDK stream payloads are
// not an RPC contract, and carrying every inferred route through the root app
// exceeds TypeScript's instantiation depth.
export function createChatRoutes(deps: ChatRouteDeps): Hono<Env> {
  const { sumoId } = deps

  const sessionStore = new SessionStore()
  const serviceDeps = {
    klavis: deps.klavis,
    sumoId,
    aiSdkDevtoolsEnabled: deps.aiSdkDevtoolsEnabled,
    serverPort: deps.serverPort,
    resourcesDir: deps.resourcesDir,
    activity: deps.activity,
    acpRuntime: deps.acpRuntime,
    conversationRuns: deps.conversationRuns,
    consent: deps.consent,
  }
  const service = new ChatService({
    ...serviceDeps,
    sessionStore,
    browser: deps.browser,
    browserMcp: deps.onDevice
      ? { createLease: (input) => deps.browserMcp.createLease(input) }
      : deps.browserMcp,
    deviceId: deps.onDevice,
  })

  // SumoLink: a phone's chats run in a service of their own whose tools act on
  // that phone's browser (the lease carries it). The conversation stays the
  // phone's until it ends, so stop and delete reach the right service.
  const phoneBrowsers = deps.phoneBrowsers ?? new PhoneBrowsers()
  const listProviders = deps.listProviders ?? (() => dbProviderStore.listLlm())
  const conversationStore = deps.conversationStore ?? new DbConversationStore()
  const phoneServices = new WeakMap<Browser, ChatService>()
  const phoneConversations = new Map<string, ChatService>()
  // Each chat a phone started is that phone's, by its id: another
  // phone cannot read, follow, answer or stop it, nor the desktop's chats.
  const phoneOwners = new Map<string, string>()
  // The folder the PC last gave each thread; a thread's own
  // folder wins over Settings' folder for phone chats.
  const threadFolders = new Map<string, string>()
  /** The phone a chat belongs to: null for the desktop's, undefined when new. */
  const ownerOf = async (
    conversationId: string,
  ): Promise<string | null | undefined> => {
    const live = phoneOwners.get(conversationId)
    if (live) return live
    try {
      const stored = await conversationStore.get(conversationId)
      return stored ? (stored.deviceId ?? null) : undefined
    } catch {
      return null
    }
  }
  /** Whether the asker may use this chat: the desktop always, a phone its own. */
  const mayUse = async (
    c: Context<Env>,
    conversationId: string,
  ): Promise<boolean> => {
    const phone = phoneOf(c)
    if (!phone) return true
    return (
      phone.device !== null && (await ownerOf(conversationId)) === phone.device
    )
  }
  const phoneService = async (
    device: string,
    port: number,
    filesPort: number | null,
  ): Promise<ChatService> => {
    const browser = await phoneBrowsers.get(device, port)
    let phone = phoneServices.get(browser)
    if (!phone) {
      phone = new ChatService({
        ...serviceDeps,
        sessionStore: new SessionStore(),
        deviceId: device,
        phoneFilesPort: filesPort ?? undefined,
        browser,
        browserMcp: {
          createLease: (input) =>
            deps.browserMcp.createLease({
              ...input,
              browserSession: browser.session,
            }),
        },
      })
      phoneServices.set(browser, phone)
    }
    return phone
  }
  const serviceFor = (conversationId: string): ChatService =>
    phoneConversations.get(conversationId) ?? service
  const runOnPhone = async (
    caller: PhoneCaller,
    request: HydratedChatRequest,
    signal: AbortSignal,
  ): Promise<Response> => {
    const device = caller.device
    if (device === null) {
      return Response.json(
        { error: 'SumoLink did not identify the phone. Update SumoLink.' },
        { status: 400 },
      )
    }
    const owner = await ownerOf(request.conversationId)
    if (owner !== undefined && owner !== device) {
      return Response.json({ error: 'Forbidden' }, { status: 403 })
    }
    let phone: ChatService
    try {
      phone = await phoneService(device, caller.port, caller.filesPort ?? null)
    } catch (error) {
      logger.warn('The phone browser is not reachable', {
        error: error instanceof Error ? error.message : String(error),
      })
      return Response.json(
        { error: "The phone's browser is not responding over SumoLink" },
        { status: 503 },
      )
    }
    phoneConversations.set(request.conversationId, phone)
    phoneOwners.set(request.conversationId, device)
    return phone.processMessage(request, signal)
  }

  const app = new Hono<Env>()
  app.post('/', zValidator('json', ChatRequestSchema), async (c) => {
    let parsed = c.req.valid('json')
    const phone = phoneOf(c)
    if (phone !== null) {
      const phoneRequest = await asPhoneRequest(c, parsed, listProviders)
      if (!phoneRequest) {
        return c.json({ error: 'Phones can only run Sumo chats' }, 400)
      }
      // The folder the person at the PC gave phone chats (off by
      // default); the phone itself never names one.
      const folder = await phoneWorkingDir(
        threadFolders.get(phoneRequest.conversationId),
      )
      parsed = folder
        ? { ...phoneRequest, userWorkingDir: folder }
        : phoneRequest
    } else if (parsed.userWorkingDir && isTrustedAppRequest(c)) {
      threadFolders.set(parsed.conversationId, parsed.userWorkingDir)
    }
    const parsedBrowserRequest = isSumoChatRequest(parsed) ? parsed : null
    if (!parsedBrowserRequest && !isTrustedAppRequest(c)) {
      return c.json({ error: 'Forbidden' }, 403)
    }
    // Sumo: Auto and Social media skip the cards; a page or another extension
    // never turns them on.
    if (parsed.consentMode !== 'manual' && !isSumoAppRequest(c)) {
      return c.json({ error: 'Forbidden' }, 403)
    }

    // The provider configuration is filled from the stored row here rather than
    // shipped on every message. A client from before this change sends it all
    // inline and simply finds nothing to overlay.
    let request: HydratedChatRequest
    if (parsedBrowserRequest) {
      const hydrated = await hydrateChatProvider(
        parsedBrowserRequest,
        deps.providerStore ?? credentialedProviderLookup,
      )
      if (!hydrated.ok) return c.json({ error: hydrated.error }, 400)
      // A sumo request is otherwise allowed without the app-origin check,
      // on the reasoning that it carries its own credentials and so can only
      // spend what the caller already held.
      //
      // Two things break that reasoning, and both have to be caught. Naming a
      // stored provider has the server supply the key. So does naming one of
      // the provider types the server credentials itself: the oauth three take
      // a token from this machine's store and sumo takes the gateway
      // credential, none of which the request carries. A caller that genuinely
      // brought its own key is as unrestricted as it was before.
      const usesServerCredentials =
        hydrated.usedStoredProvider ||
        SERVER_CREDENTIALED_PROVIDERS.has(hydrated.request.provider)
      if (usesServerCredentials && !isTrustedAppRequest(c)) {
        return c.json({ error: 'Forbidden' }, 403)
      }
      request = hydrated.request
    } else {
      request = parsed as AcpChatRequest
    }
    const browserRequest = isSumoChatRequest(request) ? request : null

    const provider = browserRequest?.provider ?? request.target.type
    const model = browserRequest?.model
    const baseUrl = browserRequest?.baseUrl

    Sentry.getCurrentScope().setTag(
      'request-type',
      request.isScheduledTask ? 'schedule' : 'chat',
    )
    Sentry.setContext('request', {
      provider,
      model,
      baseUrl: baseUrl
        ? (() => {
            try {
              return new URL(baseUrl).origin
            } catch {
              return undefined
            }
          })()
        : undefined,
    })

    logger.info('Chat request received', {
      conversationId: request.conversationId,
      provider,
      model,
    })

    if (phone === null) {
      return service.processMessage(request, c.req.raw.signal)
    }
    return runOnPhone(phone, request, c.req.raw.signal)
  })
  app.get('/panels', (c) => {
    if (!isTrustedAppRequest(c)) {
      return c.json({ error: 'Forbidden' }, 403)
    }
    return panelAssignmentsResponse(service.subscribePanelAssignments())
  })
  app.delete('/panels/:tabId', (c) => {
    if (!isTrustedAppRequest(c)) return c.json({ error: 'Forbidden' }, 403)
    const tabId = Number(c.req.param('tabId'))
    if (!Number.isInteger(tabId) || tabId < 0)
      return c.json({ error: 'Invalid tab id' }, 400)
    service.removePanelTab(tabId)
    return c.json({ success: true })
  })
  app.get('/:conversationId/state', async (c) => {
    // Keep this handler's type shallow: combining an awaited response with the
    // Zod middleware overload exceeds TypeScript's depth in the composed API.
    const parsed = ConversationIdParamSchema.safeParse(c.req.param())
    if (!parsed.success)
      return c.json({ error: 'Invalid conversation id' }, 400)
    if (!(await mayUse(c, parsed.data.conversationId)))
      return c.json({ error: 'Conversation not found' }, 404)
    const snapshot = await serviceFor(
      parsed.data.conversationId,
    ).getRunSnapshot(parsed.data.conversationId)
    if (!snapshot) return c.json({ error: 'Conversation not found' }, 404)
    c.header('Cache-Control', 'no-store')
    return c.json(snapshot)
  })
  app.get(
    '/:conversationId/stream',
    zValidator('param', ConversationIdParamSchema),
    async (c) => {
      const { conversationId } = c.req.valid('param')
      if (!(await mayUse(c, conversationId)))
        return c.json({ error: 'Conversation not found' }, 404)
      // The run may finish after a panel hydrates `state` but before this GET.
      // Completed records still replay their buffered chunks, closing that race
      // without making the panel reconstruct an assistant message itself.
      try {
        const stream = serviceFor(conversationId).subscribe(
          conversationId,
          c.req.query('runId'),
        )
        return stream
          ? createUIMessageStreamResponse({ stream })
          : new Response(null, { status: 204 })
      } catch (error) {
        if (!(error instanceof ConversationRunNotFoundError)) throw error
        // A newer turn won the state/stream race. The panel must hydrate again;
        // replaying that new stream onto an older snapshot would mix turns.
        return c.json({ error: 'Conversation run changed' }, 409)
      }
    },
  )
  // Sumo: the steps of this chat waiting for the user's OK. Only the Sumo app
  // may answer them: a page or an outside client cannot approve its own step.
  app.get('/:conversationId/consent', async (c) => {
    if (!isTrustedAppRequest(c)) return c.json({ error: 'Forbidden' }, 403)
    const parsed = ConversationIdParamSchema.safeParse(c.req.param())
    if (!parsed.success)
      return c.json({ error: 'Invalid conversation id' }, 400)
    if (!(await mayUse(c, parsed.data.conversationId)))
      return c.json({ error: 'Conversation not found' }, 404)
    c.header('Cache-Control', 'no-store')
    return c.json({
      pending: deps.consent?.list(parsed.data.conversationId) ?? [],
    })
  })
  app.post(
    '/:conversationId/consent/:consentId',
    zValidator('json', ConsentAnswerSchema),
    async (c) => {
      // The user answers on the desktop, or on their paired phone (SumoLink).
      if (!isSumoAppRequest(c) && phoneOf(c) === null) {
        return c.json({ error: 'Forbidden' }, 403)
      }
      const parsed = ConversationIdParamSchema.safeParse({
        conversationId: c.req.param('conversationId'),
      })
      if (!parsed.success)
        return c.json({ error: 'Invalid conversation id' }, 400)
      if (!(await mayUse(c, parsed.data.conversationId)))
        return c.json({ error: 'No pending request with that ID' }, 404)
      const answered =
        deps.consent?.decide(
          parsed.data.conversationId,
          c.req.param('consentId'),
          c.req.valid('json').choice,
        ) ?? false
      return answered
        ? c.json({ success: true })
        : c.json({ error: 'No pending request with that ID' }, 404)
    },
  )
  // Sumo: the Manual / Auto switch flipped during a run; the next step reads it.
  app.post(
    '/:conversationId/consent-mode',
    zValidator('json', ConsentModeSchema),
    (c) => {
      if (!isSumoAppRequest(c)) return c.json({ error: 'Forbidden' }, 403)
      const parsed = ConversationIdParamSchema.safeParse({
        conversationId: c.req.param('conversationId'),
      })
      if (!parsed.success)
        return c.json({ error: 'Invalid conversation id' }, 400)
      const applied =
        deps.consent?.setMode(
          parsed.data.conversationId,
          c.req.valid('json').mode,
        ) ?? false
      return c.json({ success: true, applied })
    },
  )
  app.post(
    '/:conversationId/stop',
    zValidator('param', ConversationIdParamSchema),
    async (c) => {
      const { conversationId } = c.req.valid('param')
      if (!(await mayUse(c, conversationId)))
        return c.json({ error: 'Conversation not found' }, 404)
      return c.json({
        stopped: await serviceFor(conversationId).stop(conversationId),
      })
    },
  )
  // Sumo: the tabs linked in the assistant window, sent each time
  // they change, mid-run too. Linked tabs join the conversation's tab group;
  // unlinked ones leave it and the run no longer drives them.
  app.post(
    '/:conversationId/linked-tabs',
    zValidator('param', ConversationIdParamSchema),
    zValidator('json', LinkedTabsSchema),
    async (c) => {
      const { conversationId } = c.req.valid('param')
      if (!(await mayUse(c, conversationId)))
        return c.json({ error: 'Conversation not found' }, 404)
      const { tabIds, was } = c.req.valid('json')
      deps.browserMcp.setLinkedTabs(conversationId, tabIds, was)
      return c.json({ success: true })
    },
  )
  // Sumo: the tabs this conversation's runs opened themselves; the
  // assistant window keeps them after a run, never another chat's tabs.
  app.get(
    '/:conversationId/run-tabs',
    zValidator('param', ConversationIdParamSchema),
    async (c) => {
      const { conversationId } = c.req.valid('param')
      if (!(await mayUse(c, conversationId)))
        return c.json({ error: 'Conversation not found' }, 404)
      c.header('Cache-Control', 'no-store')
      return c.json({
        tabIds: deps.browserMcp.runOpenedTabs(conversationId),
        groupTitle: deps.browserMcp.runGroupTitle(conversationId) ?? null,
      })
    },
  )
  // Sumo: the conversation's open tabs when the app knows none, as after a
  // restart. Their panels show the conversation from then on.
  app.post('/:conversationId/find-tabs', async (c) => {
    // No Zod middleware, as in /state above.
    const parsed = ConversationIdParamSchema.safeParse(c.req.param())
    if (!parsed.success)
      return c.json({ error: 'Invalid conversation id' }, 400)
    const { conversationId } = parsed.data
    if (!(await mayUse(c, conversationId)))
      return c.json({ error: 'Conversation not found' }, 404)
    const tabIds = await deps.browserMcp.runGroupTabs(conversationId)
    service.restorePanels(conversationId, tabIds)
    return c.json({ tabIds })
  })
  // Sumo: a message for the running turn. It joins the turn at its
  // next step; 404 with code no_run when no turn takes it (the panel then
  // sends it as a normal message).
  app.post(
    '/:conversationId/steer',
    zValidator('param', ConversationIdParamSchema),
    zValidator(
      'json',
      z.object({
        text: z.string().trim().min(1).max(20_000),
        intent: z.enum(['add', 'pivot']).default('add'),
      }),
    ),
    async (c) => {
      const { conversationId } = c.req.valid('param')
      if (!(await mayUse(c, conversationId)))
        return c.json({ error: 'Conversation not found' }, 404)
      const { text, intent } = c.req.valid('json')
      const queued = serviceFor(conversationId).steer(conversationId, {
        text,
        intent,
      })
      if (!queued)
        return c.json({ error: 'No task is running', code: 'no_run' }, 404)
      return c.json({ queued: true, ...queued })
    },
  )
  app.delete(
    '/:conversationId',
    zValidator('param', ConversationIdParamSchema),
    async (c) => {
      const { conversationId } = c.req.valid('param')
      if (!(await mayUse(c, conversationId)))
        return c.json({ error: 'Conversation not found' }, 404)
      const owner = serviceFor(conversationId)
      if (owner.isAcpSession(conversationId) && !isTrustedAppRequest(c)) {
        return c.json({ error: 'Forbidden' }, 403)
      }
      const result = await owner.deleteSession(conversationId)
      if (result.deleted) {
        phoneConversations.delete(conversationId)
        phoneOwners.delete(conversationId)
      }

      if (result.deleted) {
        return c.json({
          success: true,
          message: `Session ${conversationId} deleted`,
          sessionCount: result.sessionCount,
        })
      }

      return c.json(
        { success: false, message: `Session ${conversationId} not found` },
        404,
      )
    },
  )
  return app
}

function isSumoChatRequest(request: ChatRequest): request is SumoChatRequest {
  return request.target.type === 'sumo'
}

/** The paired phone asking, from a local caller only (the link itself). */
function phoneOf(c: Context<Env>): PhoneCaller | null {
  return phoneCallerOf(isLocalhostRequest(c), (name) => c.req.header(name))
}

/**
 * A phone's chat request, or null when it is not a Sumo chat. A phone names no
 * provider: its chat takes the one ticked for SumoLink.
 */
async function asPhoneRequest(
  c: Context<Env>,
  request: ChatRequest,
  listProviders: () => Promise<{ id: string; baseUrl?: string | null }[]>,
): Promise<SumoChatRequest | null> {
  if (!isSumoChatRequest(request)) return null
  // Only the fields a phone may set; never a provider of its own choosing.
  const phone = phoneChatRequest(request)
  const providerId = await phoneProviderId(
    c.req.header(PHONE_MODEL_HEADER),
    listProviders,
  )
  return providerId
    ? { ...phone, target: { ...phone.target, providerId } }
    : phone
}

/** Encodes the current background-only panel assignments as reconnectable SSE. */
function panelAssignmentsResponse(
  stream: ReadableStream<ConversationPanelAssignments>,
): Response {
  const encoder = new TextEncoder()
  const body = stream.pipeThrough(
    new TransformStream<ConversationPanelAssignments, Uint8Array>({
      transform(assignments, controller) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(assignments)}\n\n`),
        )
      },
    }),
  )
  return new Response(body, {
    headers: {
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream',
    },
  })
}
