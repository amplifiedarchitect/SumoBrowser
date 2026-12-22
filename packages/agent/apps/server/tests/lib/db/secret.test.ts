/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeDb, initializeDb } from '../../../src/lib/db'
import { oauthTokens, providers } from '../../../src/lib/db/schema'
import { setDatabaseKey } from '../../../src/lib/db/secret'

const KEY = 'a1'.repeat(32)
const OTHER_KEY = 'b2'.repeat(32)
const API_KEY = 'plain-provider-key-0123456789'
const HEADER = 'plain-header-value-0123456789'
const ACCESS = 'plain-access-token-0123456789'
const REFRESH = 'plain-refresh-token-0123456789'
const ID_TOKEN = 'plain-id-token-0123456789'
const SECRETS = [API_KEY, HEADER, ACCESS, REFRESH, ID_TOKEN]

describe("the database's secrets", () => {
  const dirs: string[] = []

  afterEach(async () => {
    closeDb()
    setDatabaseKey(null)
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })))
    dirs.length = 0
  })

  function tempDb(): string {
    const dir = mkdtempSync(join(tmpdir(), 'sumo-secret-'))
    dirs.push(dir)
    return join(dir, 'sumo.sqlite')
  }

  function save(secretKey: string | null, dbPath = tempDb()): string {
    const { db } = initializeDb({ dbPath, secretKey })
    db.insert(providers)
      .values({
        id: 'p1',
        kind: 'llm',
        type: 'openai',
        name: 'Mine',
        modelId: 'model',
        contextWindow: 128000,
        apiKey: API_KEY,
        headers: { 'X-Extra': HEADER },
        createdAt: 1,
        updatedAt: 1,
      })
      .run()
    db.insert(oauthTokens)
      .values({
        sumoId: 'install',
        provider: 'chatgpt',
        accessToken: ACCESS,
        refreshToken: REFRESH,
        registration: { hostId: 'host', idToken: ID_TOKEN },
        expiresAt: 1,
        updatedAt: 1,
      })
      .run()
    closeDb()
    return dbPath
  }

  /** Every byte Sumo's database holds on disk: the file, its log and its index. */
  function bytesOnDisk(dbPath: string): string {
    const dir = join(dbPath, '..')
    return readdirSync(dir)
      .map((name) => readFileSync(join(dir, name)).toString('latin1'))
      .join('\n')
  }

  function read(dbPath: string, secretKey: string | null) {
    const { db } = initializeDb({ dbPath, secretKey })
    return {
      provider: db.select().from(providers).get(),
      token: db.select().from(oauthTokens).get(),
    }
  }

  it('are not in the file as they are, and read back with the key', () => {
    const dbPath = save(KEY)

    const disk = bytesOnDisk(dbPath)
    for (const secret of SECRETS) expect(disk).not.toContain(secret)

    const { provider, token } = read(dbPath, KEY)
    expect(provider?.apiKey).toBe(API_KEY)
    expect(provider?.headers).toEqual({ 'X-Extra': HEADER })
    expect(token?.accessToken).toBe(ACCESS)
    expect(token?.refreshToken).toBe(REFRESH)
    expect(token?.registration).toEqual({ hostId: 'host', idToken: ID_TOKEN })
  })

  it('stored by an earlier Sumo are sealed at the next start, and gone from the file', () => {
    const dbPath = save(null)
    expect(bytesOnDisk(dbPath)).toContain(API_KEY)

    const { provider, token } = read(dbPath, KEY)
    expect(provider?.apiKey).toBe(API_KEY)
    expect(provider?.headers).toEqual({ 'X-Extra': HEADER })
    expect(token?.refreshToken).toBe(REFRESH)
    closeDb()

    const disk = bytesOnDisk(dbPath)
    for (const secret of SECRETS) expect(disk).not.toContain(secret)
  })

  it('leave an empty value empty, so "not set" still reads as not set', () => {
    const dbPath = tempDb()
    const { db, sqlite } = initializeDb({ dbPath, secretKey: KEY })
    db.insert(providers)
      .values({
        id: 'blank',
        kind: 'llm',
        type: 'openai',
        name: 'Blank',
        modelId: 'model',
        contextWindow: 128000,
        apiKey: '',
        createdAt: 1,
        updatedAt: 1,
      })
      .run()

    const raw = sqlite
      .query<{ api_key: string }, []>('SELECT api_key FROM providers')
      .get()
    expect(raw?.api_key).toBe('')
  })

  it('read as missing with another key or none, never as an error', () => {
    const dbPath = save(KEY)

    for (const key of [OTHER_KEY, null]) {
      const { provider, token } = read(dbPath, key)
      expect(provider?.apiKey).toBe('')
      expect(provider?.headers).toBeNull()
      expect(token?.accessToken).toBe('')
      closeDb()
    }
  })
})
