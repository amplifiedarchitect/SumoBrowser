/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { OAUTH_CALLBACK_URL } from '@sumo/shared/constants/sign-in'
import { EXTERNAL_URLS } from '@sumo/shared/constants/urls'
import type { OAuthCallbackServer } from '../../../../src/lib/clients/oauth/callback-server'
import { OAuthTokenManager } from '../../../../src/lib/clients/oauth/token-manager'
import { PhoneTokenStore } from '../../../../src/phone-agent/oauth'

const RSA = {
  name: 'RSASSA-PKCS1-v1_5',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: 'SHA-256',
}
const PLAN = 'chatgpt.tokens.use.direct'

const realFetch = globalThis.fetch

/** A stand-in for OpenAI's sign-in: it answers with what each test sets. */
class FakeOpenAi {
  asked: { url: string; form: URLSearchParams }[] = []
  claims: Record<string, unknown> = {}
  scope = `openid email ${PLAN}`
  tokenStatus = 200
  signer: CryptoKeyPair
  constructor(readonly keys: CryptoKeyPair) {
    this.signer = keys
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === EXTERNAL_URLS.OPENAI_JWKS) {
      const jwk = await crypto.subtle.exportKey('jwk', this.keys.publicKey)
      return Response.json({ keys: [{ ...jwk, kid: 'k1' }] })
    }
    const form = new URLSearchParams(String(init?.body))
    this.asked.push({ url, form })
    if (url === EXTERNAL_URLS.OPENAI_REVOKE) return new Response()
    if (this.tokenStatus !== 200) {
      return new Response('no', { status: this.tokenStatus })
    }
    const n = this.asked.length
    return Response.json({
      access_token: `access-${n}`,
      refresh_token: `refresh-${n}`,
      expires_in: 3600,
      scope: this.scope,
      id_token: await this.idToken(),
    })
  }

  private async idToken(): Promise<string> {
    const part = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString('base64url')
    const text = `${part({ alg: 'RS256', kid: 'k1' })}.${part({
      iss: EXTERNAL_URLS.OPENAI_ISSUER,
      sub: 'person-1',
      email: 'person@example.com',
      exp: Date.now() / 1000 + 600,
      ...this.claims,
    })}`
    const signature = await crypto.subtle.sign(
      RSA.name,
      this.signer.privateKey,
      new TextEncoder().encode(text),
    )
    return `${text}.${Buffer.from(signature).toString('base64url')}`
  }
}

describe('Sign in with ChatGPT', () => {
  let openAi: FakeOpenAi
  let store: PhoneTokenStore
  let manager: OAuthTokenManager

  beforeEach(async () => {
    openAi = new FakeOpenAi(await newKeys())
    globalThis.fetch = openAi.fetch as typeof fetch
    store = new PhoneTokenStore(() => {})
    manager = new OAuthTokenManager(store, 'sumo', {
      ensureRunning: async () => {},
      stop: () => {},
    } as unknown as OAuthCallbackServer)
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  async function open(): Promise<URLSearchParams> {
    const url = new URL(await manager.generateAuthorizationUrl('chatgpt-pro'))
    expect(url.origin + url.pathname).toBe(EXTERNAL_URLS.OPENAI_AUTH)
    return url.searchParams
  }

  async function signIn(issued = 'issued-1') {
    const asked = await open()
    openAi.claims = { aud: issued, nonce: asked.get('nonce') }
    await manager.handleCallback('code', asked.get('state') ?? '', issued)
    return asked
  }

  it('registers this copy as Sumo the first time', async () => {
    const asked = await signIn()

    expect(asked.get('client_id')).toBe('dynamic_agent_client')
    expect(asked.get('agent_name_hint')).toBe('Sumo')
    expect(asked.get('ext_agent_host_id')).toStartWith('urn:uuid:')
    expect(asked.get('redirect_uri')).toBe(OAUTH_CALLBACK_URL)
    expect(asked.get('scope')?.split(' ')).toContain(PLAN)
    expect(asked.has('originator')).toBe(false)

    const exchange = openAi.asked[0]
    expect(exchange.url).toBe(EXTERNAL_URLS.OPENAI_TOKEN)
    expect(exchange.form.get('client_id')).toBe('issued-1')
    expect(exchange.form.get('resource')).toBe(EXTERNAL_URLS.OPENAI_API)
    expect(manager.getStatus('chatgpt-pro')).toMatchObject({
      authenticated: true,
      email: 'person@example.com',
    })
  })

  it('uses its own id again after a sign-out, and revokes the old sign-in', async () => {
    const first = await signIn()
    await manager.signOut('chatgpt-pro')

    expect(openAi.asked.at(-1)?.url).toBe(EXTERNAL_URLS.OPENAI_REVOKE)
    expect(manager.getTokens('chatgpt-pro')).toBeNull()
    expect(manager.getStatus('chatgpt-pro').authenticated).toBe(false)

    const again = await signIn()
    expect(again.get('client_id')).toBe('issued-1')
    expect(again.has('agent_name_hint')).toBe(false)
    expect(again.get('ext_agent_host_id')).toBe(first.get('ext_agent_host_id'))
  })

  it('registers anew when the provider no longer answers for the old id', async () => {
    await signIn()
    await manager.signOut('chatgpt-pro')
    expect((await open()).get('client_id')).toBe('issued-1')
    expect((await open()).get('client_id')).toBe('dynamic_agent_client')
  })

  it.each([
    ['another sign-in', { nonce: 'old' }],
    ['another app', { aud: 'other' }],
    ['unexpected issuer', { iss: 'https://example.com' }],
    ['an expired answer', { exp: 1 }],
  ])('refuses an identity for %s', async (_name, claims) => {
    const asked = await open()
    openAi.claims = { aud: 'i', nonce: asked.get('nonce'), ...claims }
    await expect(
      manager.handleCallback('code', asked.get('state') ?? '', 'i'),
    ).rejects.toThrow('could not be verified')
    expect(manager.getTokens('chatgpt-pro')).toBeNull()
  })

  it('refuses an identity signed by someone else', async () => {
    openAi.signer = await newKeys()
    await expect(signIn()).rejects.toThrow('the signature is invalid')
    expect(manager.getTokens('chatgpt-pro')).toBeNull()
  })

  it('refuses an answer it did not ask for', async () => {
    await open()
    await expect(manager.handleCallback('code', 'forged', 'i')).rejects.toThrow(
      'Invalid or expired',
    )
    expect(openAi.asked).toEqual([])
  })

  it('says so and asks again when the plan was not allowed', async () => {
    openAi.scope = 'openid email'
    await expect(signIn()).rejects.toThrow()
    expect(manager.getTokens('chatgpt-pro')).toBeNull()
    expect((await open()).get('prompt')).toBe('consent')
  })

  it('renews with the issued id, and keeps the sign-in through an outage', async () => {
    await signIn()
    expire()
    openAi.tokenStatus = 503
    await manager.refreshIfExpired('chatgpt-pro').catch(() => null)
    expect(store.getTokens('sumo', 'chatgpt-pro')).not.toBeNull()

    openAi.tokenStatus = 200
    const tokens = await manager.refreshIfExpired('chatgpt-pro')
    const renewal = openAi.asked.at(-1)?.form
    expect(renewal?.get('grant_type')).toBe('refresh_token')
    expect(renewal?.get('client_id')).toBe('issued-1')
    expect(renewal?.get('resource')).toBe(EXTERNAL_URLS.OPENAI_API)
    expect(tokens?.accessToken).toBe('access-3')
    expect(tokens?.registration?.clientId).toBe('issued-1')
  })

  it('signs out when OpenAI ended the sign-in', async () => {
    await signIn()
    expire()
    openAi.tokenStatus = 400
    await manager.refreshIfExpired('chatgpt-pro').catch(() => null)
    expect(store.getTokens('sumo', 'chatgpt-pro')).toBeNull()
  })

  it('does not use a sign-in from before Sumo had its own', () => {
    store.upsertTokens('sumo', 'chatgpt-pro', {
      accessToken: 'old',
      refreshToken: 'old',
      expiresAt: Date.now() + 3600_000,
    })
    expect(manager.getTokens('chatgpt-pro')).toBeNull()
    expect(manager.getStatus('chatgpt-pro').authenticated).toBe(false)
  })

  function expire() {
    const tokens = store.getTokens('sumo', 'chatgpt-pro')
    if (!tokens) throw new Error('nobody is signed in')
    store.upsertTokens('sumo', 'chatgpt-pro', { ...tokens, expiresAt: 1 })
  }
})

function newKeys(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(RSA, true, ['sign', 'verify'])
}
