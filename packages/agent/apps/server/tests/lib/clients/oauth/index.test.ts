/**
 * @license
 * Copyright 2025 BrowserOS
 */

import { afterEach, describe, expect, it, spyOn } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getOAuthTokenManager,
  initializeOAuth,
  shutdownOAuth,
} from '../../../../src/lib/clients/oauth'
import { closeDb, initializeDb } from '../../../../src/lib/db'

describe('OAuth client setup', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    shutdownOAuth()
    closeDb()
    await Promise.all(
      tempDirs.map((dir) => rm(dir, { recursive: true, force: true })),
    )
    tempDirs.length = 0
  })

  it('initializes a process token manager backed by the Sumo database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sumo-oauth-index-test-'))
    tempDirs.push(dir)
    const handle = initializeDb({
      dbPath: join(dir, 'db', 'sumo.sqlite'),
    })

    const manager = initializeOAuth(handle.db, 'sumo-1')

    expect(getOAuthTokenManager()).toBe(manager)
    expect(manager.getStatus('github-copilot')).toEqual({
      authenticated: false,
      email: undefined,
      provider: 'github-copilot',
    })

    manager.storeTokens('github-copilot', {
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresIn: 3600,
    })

    expect(manager.getStatus('github-copilot')).toEqual({
      authenticated: true,
      email: undefined,
      provider: 'github-copilot',
    })
  })

  it('stops and clears the current process token manager', () => {
    const handle = initializeTestDb()
    const firstManager = initializeOAuth(handle.db, 'sumo-1')
    const stopFirst = spyOn(firstManager, 'stopCallbackServer')

    const secondManager = initializeOAuth(handle.db, 'sumo-2')

    expect(stopFirst).toHaveBeenCalledTimes(1)
    expect(getOAuthTokenManager()).toBe(secondManager)

    const stopSecond = spyOn(secondManager, 'stopCallbackServer')

    shutdownOAuth()

    expect(stopSecond).toHaveBeenCalledTimes(1)
    expect(getOAuthTokenManager()).toBeNull()
  })

  function initializeTestDb() {
    const dir = mkdtempSync(join(tmpdir(), 'sumo-oauth-index-test-'))
    tempDirs.push(dir)
    return initializeDb({
      dbPath: join(dir, 'db', 'sumo.sqlite'),
    })
  }
})
