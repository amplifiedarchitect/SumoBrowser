/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { Database as BunDatabase } from 'bun:sqlite'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { customType } from 'drizzle-orm/sqlite-core'

/**
 * The database's secrets (sign-in tokens, provider keys) are stored sealed
 * with the key the browser gives this server at launch (SUMO_DATABASE_KEY).
 * The browser keeps that key wrapped by the operating system's protection for
 * the user, so a copy of the database file holds nothing a reader can use.
 *
 * Without a key (a server started by hand, the phone's agent) values are
 * stored as they are, and a value sealed earlier reads as empty.
 */
const SEALED = 'sumo1:'
const IV_BYTES = 12
const TAG_BYTES = 16

/** Every column `secretText` or `secretJson` defines: [table, column]. */
const SECRET_COLUMNS = [
  ['providers', 'api_key'],
  ['providers', 'access_key_id'],
  ['providers', 'secret_access_key'],
  ['providers', 'session_token'],
  ['providers', 'headers'],
  ['oauth_tokens', 'access_token'],
  ['oauth_tokens', 'refresh_token'],
  ['oauth_tokens', 'registration'],
] as const

let key: Buffer | null = null

export function setDatabaseKey(hex: string | null | undefined): void {
  key = hex && /^[0-9a-f]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null
}

/** An empty value stays empty: the provider store's SQL reads '' as "not set". */
export function sealSecret(plain: string): string {
  if (!key || plain === '') return plain
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return (
    SEALED + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
  )
}

/** Empty for a value this server's key does not open: the user signs in again. */
export function openSecret(stored: string): string {
  if (!stored.startsWith(SEALED)) return stored
  if (!key) return ''
  try {
    const raw = Buffer.from(stored.slice(SEALED.length), 'base64')
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      raw.subarray(0, IV_BYTES),
    )
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
    return Buffer.concat([
      decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8')
  } catch {
    return ''
  }
}

export const secretText = customType<{ data: string; driverData: string }>({
  dataType: () => 'text',
  toDriver: sealSecret,
  fromDriver: openSecret,
})

export const secretJson = <T>(name: string) =>
  customType<{ data: T; driverData: string }>({
    dataType: () => 'text',
    toDriver: (value) => sealSecret(JSON.stringify(value)),
    fromDriver: (stored) => JSON.parse(openSecret(stored) || 'null') as T,
  })(name)

/**
 * Seals the rows an earlier Sumo stored as they were, then rewrites the file
 * so their old bytes are gone from it too. Returns how many values it sealed.
 */
export function sealStoredSecrets(sqlite: BunDatabase): number {
  if (!key) return 0
  let sealed = 0
  for (const [table, column] of SECRET_COLUMNS) {
    const rows = sqlite
      .query<{ id: number; value: string }, []>(
        `SELECT rowid AS id, ${column} AS value FROM ${table}
         WHERE ${column} IS NOT NULL AND ${column} NOT LIKE '${SEALED}%'`,
      )
      .all()
    const update = sqlite.query(
      `UPDATE ${table} SET ${column} = ? WHERE rowid = ?`,
    )
    for (const row of rows) {
      update.run(sealSecret(row.value), row.id)
      sealed += 1
    }
  }
  if (sealed > 0) {
    sqlite.exec('VACUUM')
    sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  }
  return sealed
}
