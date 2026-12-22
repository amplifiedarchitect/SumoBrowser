/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LLM_PROVIDERS } from '@sumo/shared/schemas/llm'
import { resolveLLMConfig } from '../../../../src/lib/clients/llm/config'
import {
  initializeOAuth,
  shutdownOAuth,
} from '../../../../src/lib/clients/oauth'
import { OAuthTokenStore } from '../../../../src/lib/clients/oauth/token-store'
import { closeDb, initializeDb } from '../../../../src/lib/db'

describe('resolveLLMConfig', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    shutdownOAuth()
    closeDb()
    await Promise.all(
      tempDirs.map((dir) => rm(dir, { recursive: true, force: true })),
    )
    tempDirs.length = 0
  })

  it('defaults ChatGPT OAuth providers to GPT-5.5', async () => {
    const sumoId = 'sumo-id'
    const dir = mkdtempSync(join(tmpdir(), 'sumo-llm-config-test-'))
    tempDirs.push(dir)
    const handle = initializeDb({
      dbPath: join(dir, 'db', 'sumo.sqlite'),
    })
    initializeOAuth(handle.db, sumoId)
    new OAuthTokenStore(handle.db).upsertTokens(sumoId, 'chatgpt-pro', {
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresAt: Date.now() + 3600_000,
      registration: { hostId: 'urn:uuid:1', clientId: 'issued' },
    })

    const resolved = await resolveLLMConfig(
      { provider: LLM_PROVIDERS.CHATGPT_PRO },
      sumoId,
    )

    expect(resolved).toMatchObject({
      provider: LLM_PROVIDERS.CHATGPT_PRO,
      model: 'gpt-5.5',
      apiKey: 'access-token',
      upstreamProvider: 'openai',
    })
  })
})
