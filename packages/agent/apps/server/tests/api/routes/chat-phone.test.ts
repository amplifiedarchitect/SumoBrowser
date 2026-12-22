import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { requireTrustedOrigin } from '../../../src/api/middleware/require-trusted-origin'
import { createChatRoutes } from '../../../src/api/routes/chat'
import type { ChatProviderLookup } from '../../../src/api/services/chat-provider-config'
import {
  PHONE_CDP_HEADER,
  PHONE_DEVICE_HEADER,
  PHONE_MODEL_HEADER,
} from '../../../src/api/services/phone-link'
import { SUMO_APP_ORIGIN } from '../../../src/api/utils/cors'
import type { ProviderRow } from '../../../src/lib/db/schema'

const local = {
  server: { requestIP: () => ({ address: '127.0.0.1', port: 1 }) },
}

function provider(id: string, baseUrl: string | null): ProviderRow {
  return {
    id,
    kind: 'llm',
    type: 'openai-compatible',
    name: id,
    modelId: 'qwen',
    reasoningEffort: null,
    isDefault: id === 'default-1',
    createdAt: 1,
    updatedAt: 2,
    baseUrl,
    supportsImages: true,
    contextWindow: 32000,
    temperature: 0.2,
    apiKey: null,
    accessKeyId: null,
    secretAccessKey: null,
    sessionToken: null,
    resourceName: null,
    region: null,
    reasoningSummary: null,
    workingDirectory: null,
    customConfig: null,
  }
}

const ROWS = [
  provider('default-1', 'https://api.example.com/v1'),
  provider('llama-1', 'http://127.0.0.1:8090/v1'),
]

/** The routes with a phone that does not answer, recording which provider each chat asked for. */
function setup() {
  const asked: string[] = []
  const phonesAsked: number[] = []
  const providerStore: ChatProviderLookup = {
    get: async (id) => {
      asked.push(id)
      return ROWS.find((row) => row.id === id) ?? null
    },
    getDefault: async () => {
      asked.push('(default)')
      return ROWS[0]
    },
  }
  const chat = createChatRoutes({
    browser: { isCdpConnected: () => false } as never,
    browserMcp: {} as never,
    serverPort: 32123,
    providerStore,
    listProviders: async () => ROWS,
    phoneBrowsers: {
      get: async (device, port) => {
        phonesAsked.push(`${device}@${port}`)
        throw new Error('no phone')
      },
    },
    // Stored chats: one from phone-b, one from the desktop.
    conversationStore: {
      get: async (id: string) =>
        (
          ({
            [PHONE_B_CHAT]: { deviceId: 'phone-b' },
            [DESKTOP_CHAT]: {},
          }) as Record<string, unknown>
        )[id] as never,
    },
  })
  // The server's blanket Origin check runs before every route (routes/index.ts).
  const app = new Hono().use('/*', requireTrustedOrigin()).route('/', chat)
  return { app, asked, phonesAsked }
}

function phoneChat(
  app: ReturnType<typeof setup>['app'],
  headers: Record<string, string>,
  body: Record<string, unknown> = {},
  env: object | undefined = local,
) {
  return app.request(
    '/',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Host: '127.0.0.1:32123',
        // What SumoLink sends with every relayed phone request.
        Origin: SUMO_APP_ORIGIN,
        ...headers,
      },
      body: JSON.stringify({
        conversationId: '00000000-0000-4000-8000-000000000016',
        message: 'open youtube',
        ...body,
      }),
    },
    env,
  )
}

const PHONE_B_CHAT = '00000000-0000-4000-8000-00000000000b'
const DESKTOP_CHAT = '00000000-0000-4000-8000-00000000000d'
const PHONE_A = {
  [PHONE_CDP_HEADER]: '41234',
  [PHONE_DEVICE_HEADER]: 'phone-a',
}

describe('chats from a phone over SumoLink', () => {
  it("runs on the phone's browser and says so when the phone does not answer", async () => {
    const { app, phonesAsked } = setup()
    const response = await phoneChat(app, PHONE_A)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      error: "The phone's browser is not responding over SumoLink",
    })
    // The phone is found by its id; the port is where it answers now.
    expect(phonesAsked).toEqual(['phone-a@41234'])
  })

  it("never runs another phone's chat or the desktop's (note 24)", async () => {
    const { app, phonesAsked } = setup()
    for (const conversationId of [PHONE_B_CHAT, DESKTOP_CHAT]) {
      const response = await phoneChat(app, PHONE_A, { conversationId })
      expect(response.status).toBe(403)
    }
    expect(phonesAsked).toEqual([])
    // Its own stored chat goes on as before.
    const own = await phoneChat(
      app,
      { [PHONE_CDP_HEADER]: '41234', [PHONE_DEVICE_HEADER]: 'phone-b' },
      { conversationId: PHONE_B_CHAT },
    )
    expect(own.status).toBe(503)
    expect(phonesAsked).toEqual(['phone-b@41234'])
  })

  it("a phone cannot read or stop another phone's chat", async () => {
    const { app } = setup()
    const ask = (path: string, method: string) =>
      app.request(
        path,
        {
          method,
          headers: {
            Host: '127.0.0.1:32123',
            Origin: SUMO_APP_ORIGIN,
            ...PHONE_A,
          },
        },
        local,
      )
    expect((await ask(`/${PHONE_B_CHAT}/state`, 'GET')).status).toBe(404)
    expect((await ask(`/${PHONE_B_CHAT}/stream`, 'GET')).status).toBe(404)
    expect((await ask(`/${PHONE_B_CHAT}/stop`, 'POST')).status).toBe(404)
    expect((await ask(`/${DESKTOP_CHAT}/consent`, 'GET')).status).toBe(404)
  })

  it('refuses a phone SumoLink did not name', async () => {
    const { app, phonesAsked } = setup()
    const response = await phoneChat(app, { [PHONE_CDP_HEADER]: '41234' })
    expect(response.status).toBe(400)
    expect(phonesAsked).toEqual([])
  })

  it('takes the provider ticked for SumoLink when the phone names none', async () => {
    const { app, asked } = setup()
    await phoneChat(app, {
      [PHONE_CDP_HEADER]: '41234',
      [PHONE_MODEL_HEADER]: 'http://localhost:8090/v1/',
    })
    expect(asked).toEqual(['llama-1'])
  })

  it('never takes a provider the phone names (Link security review)', async () => {
    const { app, asked } = setup()
    await phoneChat(
      app,
      {
        [PHONE_CDP_HEADER]: '41234',
        [PHONE_MODEL_HEADER]: 'http://localhost:8090/v1/',
      },
      { providerId: 'paid-cloud', target: { type: 'sumo', providerId: 'x' } },
    )
    expect(asked).toEqual(['llama-1'])
  })

  it('takes the selected provider when none matches the Link model', async () => {
    const { app, asked } = setup()
    await phoneChat(app, {
      [PHONE_CDP_HEADER]: '41234',
      [PHONE_MODEL_HEADER]: 'http://127.0.0.1:9999/v1',
    })
    expect(asked).toEqual(['(default)'])
  })

  it('ignores the phone header from a caller that is not local', async () => {
    const { app, phonesAsked } = setup()
    const response = await phoneChat(
      app,
      { [PHONE_CDP_HEADER]: '41234' },
      {},
      {},
    )
    expect(phonesAsked).toEqual([])
    expect(response.status).toBe(403)
  })

  it('refuses a coding-agent chat from a phone', async () => {
    const { app, phonesAsked } = setup()
    const response = await phoneChat(
      app,
      { [PHONE_CDP_HEADER]: '41234' },
      { target: { type: 'claude', agentId: 'a1' } },
    )
    expect(response.status).toBe(400)
    expect(phonesAsked).toEqual([])
  })
})
