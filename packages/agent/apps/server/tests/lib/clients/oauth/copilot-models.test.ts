/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { EXTERNAL_URLS } from '@sumo/shared/constants/urls'
import { createOAuthRoutes } from '../../../../src/api/routes/oauth'
import type { OAuthCallbackServer } from '../../../../src/lib/clients/oauth/callback-server'
import { OAuthTokenManager } from '../../../../src/lib/clients/oauth/token-manager'
import { PhoneTokenStore } from '../../../../src/phone-agent/oauth'

const realFetch = globalThis.fetch
let asked: { url: string; auth: string | null }[] = []

function model(id: string, more: Record<string, unknown> = {}) {
  return {
    id,
    model_picker_enabled: false,
    capabilities: {
      limits: { max_prompt_tokens: 64000, max_output_tokens: 4096 },
      supports: { tool_calls: true, vision: id === 'gpt-4o' },
    },
    ...more,
  }
}

function gitHubLists(data: unknown[], status = 200) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    asked.push({
      url: String(input),
      auth: new Headers(init?.headers).get('authorization'),
    })
    return Response.json({ data }, { status })
  }) as typeof fetch
}

function routes(signedIn = true) {
  const manager = new OAuthTokenManager(
    new PhoneTokenStore(() => {}),
    'phone',
    {} as OAuthCallbackServer,
  )
  if (signedIn) {
    manager.storeTokens('github-copilot', {
      accessToken: 'token-1',
      refreshToken: '',
      expiresIn: 0,
    })
  }
  return createOAuthRoutes({ tokenManager: manager })
}

async function listed(data: unknown[]) {
  gitHubLists(data)
  const response = await routes().request('/github-copilot/models')
  expect(response.status).toBe(200)
  return ((await response.json()) as { models: { id: string }[] }).models
}

afterEach(() => {
  globalThis.fetch = realFetch
  asked = []
})

describe('the models a Copilot account has', () => {
  it('starts a Free account with gpt-4o, without the dated copies', async () => {
    // What GitHub answers a Copilot Free account.
    const models = await listed(
      [
        'gpt-4o-mini-2024-07-18',
        'gpt-4o-2024-11-20',
        'gpt-4o-2024-08-06',
        'gpt-3.5-turbo-0613',
        'gpt-3.5-turbo',
        'gpt-4o-mini',
        'gpt-4o',
      ].map((id) => model(id)),
    )
    expect(models.map((m) => m.id)).toEqual([
      'gpt-4o',
      'gpt-3.5-turbo',
      'gpt-4o-mini',
    ])
    expect(models[0]).toEqual({
      id: 'gpt-4o',
      name: 'gpt-4o',
      contextLength: 64000,
      supportsImages: true,
    } as (typeof models)[0])
    expect(asked).toEqual([
      {
        url: `${EXTERNAL_URLS.GITHUB_COPILOT_API}/models`,
        auth: 'Bearer token-1',
      },
    ])
  })

  it('lists what GitHub offers a paid account to pick, and Sumo can talk to', async () => {
    const pick = { model_picker_enabled: true }
    const models = await listed([
      model('gpt-4o'),
      model('claude-sonnet-5', {
        ...pick,
        supported_endpoints: ['/chat/completions', '/v1/messages'],
      }),
      model('gpt-5.3-codex', { ...pick, supported_endpoints: ['/responses'] }),
      model('gemini-3.8-flash', { ...pick, policy: { state: 'disabled' } }),
      model('text-embedding-3', { ...pick, capabilities: {} }),
      model('gpt-5-mini', pick),
    ])
    expect(models.map((m) => m.id)).toEqual(['gpt-5-mini', 'claude-sonnet-5'])
  })

  it('says why when there is no list', async () => {
    const signedOut = await routes(false).request('/github-copilot/models')
    expect(signedOut.status).toBe(401)
    gitHubLists([], 500)
    const failed = await routes().request('/github-copilot/models')
    expect(failed.status).toBe(502)
    const other = await routes().request('/anthropic/models')
    expect(other.status).toBe(404)
  })
})
