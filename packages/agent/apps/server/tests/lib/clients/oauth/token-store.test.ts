/**
 * @license
 * Copyright 2025 BrowserOS
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OAuthTokenStore } from '../../../../src/lib/clients/oauth/token-store'
import { closeDb, initializeDb } from '../../../../src/lib/db'

describe('OAuthTokenStore', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    closeDb()
    await Promise.all(
      tempDirs.map((dir) => rm(dir, { recursive: true, force: true })),
    )
    tempDirs.length = 0
  })

  it('stores, updates, reads, reports status, and deletes provider tokens', () => {
    const store = createStore()

    store.upsertTokens('sumo-1', 'github-copilot', {
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: 1234,
      email: 'user@example.com',
      accountId: 'account-1',
    })

    expect(store.getTokens('sumo-1', 'github-copilot')).toEqual({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: 1234,
      email: 'user@example.com',
      accountId: 'account-1',
    })
    expect(store.getStatus('sumo-1', 'github-copilot')).toEqual({
      authenticated: true,
      email: 'user@example.com',
      provider: 'github-copilot',
    })

    store.upsertTokens('sumo-1', 'github-copilot', {
      accessToken: 'access-2',
      refreshToken: '',
      expiresAt: 0,
    })

    expect(store.getTokens('sumo-1', 'github-copilot')).toEqual({
      accessToken: 'access-2',
      refreshToken: '',
      expiresAt: 0,
      email: undefined,
      accountId: undefined,
    })

    store.deleteTokens('sumo-1', 'github-copilot')

    expect(store.getTokens('sumo-1', 'github-copilot')).toBeNull()
    expect(store.getStatus('sumo-1', 'github-copilot')).toEqual({
      authenticated: false,
      email: undefined,
      provider: 'github-copilot',
    })
  })

  it("keeps this copy's registration when its person signs out", () => {
    const store = createStore()
    store.saveRegistration('sumo-1', 'chatgpt-pro', { hostId: 'urn:uuid:1' })
    expect(store.getTokens('sumo-1', 'chatgpt-pro')).toBeNull()

    store.upsertTokens('sumo-1', 'chatgpt-pro', {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: 1234,
      registration: {
        hostId: 'urn:uuid:1',
        clientId: 'issued',
        idToken: 'who',
      },
    })
    store.deleteTokens('sumo-1', 'chatgpt-pro')

    expect(store.getTokens('sumo-1', 'chatgpt-pro')).toBeNull()
    expect(store.getStatus('sumo-1', 'chatgpt-pro').authenticated).toBe(false)
    expect(store.getRegistration('sumo-1', 'chatgpt-pro')).toEqual({
      hostId: 'urn:uuid:1',
      clientId: 'issued',
    })
  })

  function createStore(): OAuthTokenStore {
    const dir = mkdtempSync(join(tmpdir(), 'sumo-oauth-store-test-'))
    tempDirs.push(dir)
    const handle = initializeDb({
      dbPath: join(dir, 'db', 'sumo.sqlite'),
    })
    return new OAuthTokenStore(handle.db)
  }
})
