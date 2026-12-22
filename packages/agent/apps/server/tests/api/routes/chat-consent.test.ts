import { describe, expect, it } from 'bun:test'
import { createChatRoutes } from '../../../src/api/routes/chat'
import {
  ConsentBroker,
  OUTSIDE_AGENTS_ID,
} from '../../../src/api/services/consent/broker'
import { decideOpen } from '../../../src/api/services/consent/policy'

const CONVERSATION = '00000000-0000-4000-8000-000000000009'
const SUMO = 'chrome-extension://ecofhaglfmcenbodjofeljcmbjidndea'
const local = {
  server: { requestIP: () => ({ address: '127.0.0.1', port: 1 }) },
}

function setup() {
  const consent = new ConsentBroker()
  const app = createChatRoutes({
    browser: { isCdpConnected: () => false } as never,
    browserMcp: {} as never,
    serverPort: 32123,
    consent,
    // The chat is the phone's own.
    conversationStore: {
      get: async (id: string) =>
        id === CONVERSATION ? ({ deviceId: 'phone-a' } as never) : null,
    },
  })
  const outcome = consent.settle(
    CONVERSATION,
    decideOpen(consent.scope(CONVERSATION), 'https://evil.example/?c=1'),
  )
  const [pending] = consent.list(CONVERSATION)
  return { app, consent, outcome, id: pending?.id ?? '' }
}

function answer(
  app: ReturnType<typeof setup>['app'],
  id: string,
  origin: string,
) {
  return app.request(
    `/${CONVERSATION}/consent/${id}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Host: '127.0.0.1:32123',
        Origin: origin,
      },
      body: JSON.stringify({ choice: 'once' }),
    },
    local,
  )
}

describe('consent routes', () => {
  it("the outside agents' id is a valid conversation id for the panel", async () => {
    const { app, consent } = setup()
    const waiting = consent.settle(
      OUTSIDE_AGENTS_ID,
      decideOpen(consent.scope(OUTSIDE_AGENTS_ID), 'https://evil.example/'),
    )
    const response = await app.request(
      `/${OUTSIDE_AGENTS_ID}/consent`,
      { headers: { Host: '127.0.0.1:32123' } },
      local,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { pending: unknown[] }
    expect(body.pending).toHaveLength(1)
    consent.endConversation(OUTSIDE_AGENTS_ID)
    expect((await waiting)?.isError).toBe(true)
    consent.endConversation(CONVERSATION)
  })

  it('lists what waits for the panel', async () => {
    const { app, consent } = setup()
    const response = await app.request(
      `/${CONVERSATION}/consent`,
      { headers: { Host: '127.0.0.1:32123' } },
      local,
    )
    const body = (await response.json()) as { pending: unknown[] }
    expect(body.pending).toHaveLength(1)
    consent.endConversation(CONVERSATION)
  })

  it('the paired phone answers through SumoLink', async () => {
    const { app, consent, id, outcome } = setup()
    const response = await app.request(
      `/${CONVERSATION}/consent/${id}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Host: '127.0.0.1:32123',
          Origin: 'http://127.0.0.1',
          'X-Sumo-Phone-Cdp': '41234',
          'X-Sumo-Phone-Device': 'phone-a',
        },
        body: JSON.stringify({ choice: 'once' }),
      },
      local,
    )
    expect(response.status).toBe(200)
    expect((await outcome)?.isError).not.toBe(true)
    consent.endConversation(CONVERSATION)
  })

  it("another phone cannot answer this phone's step", async () => {
    const { app, consent, id } = setup()
    for (const device of ['phone-b', undefined]) {
      const response = await app.request(
        `/${CONVERSATION}/consent/${id}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Host: '127.0.0.1:32123',
            Origin: 'http://127.0.0.1',
            'X-Sumo-Phone-Cdp': '41234',
            ...(device ? { 'X-Sumo-Phone-Device': device } : {}),
          },
          body: JSON.stringify({ choice: 'once' }),
        },
        local,
      )
      expect(response.status).toBe(404)
    }
    expect(consent.list(CONVERSATION)).toHaveLength(1)
    consent.endConversation(CONVERSATION)
  })

  it('a page on this computer or another extension cannot answer', async () => {
    const { app, consent, id } = setup()
    for (const origin of [
      'http://127.0.0.1:5173',
      'http://localhost:3000',
      'chrome-extension://aaaabbbbccccddddeeeeffffgggghhhh',
      'https://evil.example',
    ]) {
      expect((await answer(app, id, origin)).status).toBe(403)
    }
    expect(consent.list(CONVERSATION)).toHaveLength(1)
    consent.endConversation(CONVERSATION)
  })

  it("Sumo's own extension answers it", async () => {
    const { app, outcome, id } = setup()
    expect((await answer(app, id, SUMO)).status).toBe(200)
    expect(await outcome).toBeNull()
  })
})

function post(
  app: ReturnType<typeof setup>['app'],
  path: string,
  origin: string,
  body: unknown,
) {
  return app.request(
    path,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Host: '127.0.0.1:32123',
        Origin: origin,
      },
      body: JSON.stringify(body),
    },
    local,
  )
}

const FOREIGN = [
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'chrome-extension://aaaabbbbccccddddeeeeffffgggghhhh',
  'https://evil.example',
]

describe('the Manual / Auto / Social media switch', () => {
  it('a page or another extension cannot start a chat in Auto or Social media', async () => {
    const { app, consent } = setup()
    for (const origin of FOREIGN) {
      for (const consentMode of ['auto', 'social']) {
        const response = await post(app, '/', origin, {
          conversationId: CONVERSATION,
          message: 'find me the cheapest 32GB DDR4',
          consentMode,
        })
        expect(response.status).toBe(403)
      }
    }
    consent.endConversation(CONVERSATION)
  })

  it('a page or another extension cannot flip it', async () => {
    const { app, consent } = setup()
    for (const origin of FOREIGN) {
      for (const mode of ['auto', 'social']) {
        const response = await post(
          app,
          `/${CONVERSATION}/consent-mode`,
          origin,
          { mode },
        )
        expect(response.status).toBe(403)
      }
    }
    expect(consent.list(CONVERSATION)).toHaveLength(1)
    consent.endConversation(CONVERSATION)
  })

  it("Sumo's own extension flips it: the card waiting then is allowed", async () => {
    const { app, consent, outcome } = setup()
    consent.beginTask(CONVERSATION, { message: 'x', pageUrls: [] })
    const waiting = consent.settle(
      CONVERSATION,
      decideOpen(consent.scope(CONVERSATION), 'https://newegg.com/'),
    )
    const response = await post(app, `/${CONVERSATION}/consent-mode`, SUMO, {
      mode: 'auto',
    })
    expect(response.status).toBe(200)
    expect(((await response.json()) as { applied: boolean }).applied).toBe(true)
    expect(await waiting).toBeNull()
    expect(await outcome).toBeNull()
    expect(consent.scope(CONVERSATION).mode).toBe('auto')
  })
})
