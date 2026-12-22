/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { and, eq } from 'drizzle-orm'
import type { SumoDatabase } from '../../db'
import { type OAuthTokenRow, oauthTokens } from '../../db/schema'
import {
  type OAuthRegistration,
  type OAuthStatus,
  type OAuthTokenStore as OAuthTokenStoreContract,
  SIGNED_OUT,
  type StoredOAuthTokens,
  signedOut,
} from './token-manager'

/** Persists OAuth tokens in the Sumo Drizzle database for server-managed LLM providers. */
export class OAuthTokenStore implements OAuthTokenStoreContract {
  constructor(private readonly db: SumoDatabase) {}

  upsertTokens(
    sumoId: string,
    provider: string,
    tokens: StoredOAuthTokens,
  ): void {
    const row: OAuthTokenRow = {
      sumoId,
      provider,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresAt: tokens.expiresAt,
      email: tokens.email ?? null,
      accountId: tokens.accountId ?? null,
      registration: tokens.registration ?? null,
      updatedAt: Date.now(),
    }
    this.db
      .insert(oauthTokens)
      .values(row)
      .onConflictDoUpdate({
        target: [oauthTokens.sumoId, oauthTokens.provider],
        set: row,
      })
      .run()
  }

  getTokens(sumoId: string, provider: string): StoredOAuthTokens | null {
    const row = this.findRow(sumoId, provider)
    if (!row?.accessToken) return null
    return {
      accessToken: row.accessToken,
      refreshToken: row.refreshToken,
      expiresAt: row.expiresAt,
      email: row.email ?? undefined,
      accountId: row.accountId ?? undefined,
      ...(row.registration && { registration: row.registration }),
    }
  }

  deleteTokens(sumoId: string, provider: string): void {
    const registration = this.getRegistration(sumoId, provider)
    if (registration) {
      this.upsertTokens(sumoId, provider, signedOut(registration))
      return
    }
    this.db.delete(oauthTokens).where(tokenKey(sumoId, provider)).run()
  }

  getRegistration(sumoId: string, provider: string): OAuthRegistration | null {
    return this.findRow(sumoId, provider)?.registration ?? null
  }

  saveRegistration(
    sumoId: string,
    provider: string,
    registration: OAuthRegistration,
  ): void {
    this.upsertTokens(sumoId, provider, {
      ...(this.getTokens(sumoId, provider) ?? SIGNED_OUT),
      registration,
    })
  }

  getStatus(sumoId: string, provider: string): OAuthStatus {
    const row = this.findRow(sumoId, provider)
    return {
      authenticated: Boolean(row?.accessToken),
      email: row?.accessToken ? (row.email ?? undefined) : undefined,
      provider,
    }
  }

  private findRow(sumoId: string, provider: string): OAuthTokenRow | null {
    return (
      this.db
        .select()
        .from(oauthTokens)
        .where(tokenKey(sumoId, provider))
        .get() ?? null
    )
  }
}

function tokenKey(sumoId: string, provider: string) {
  return and(eq(oauthTokens.sumoId, sumoId), eq(oauthTokens.provider, provider))
}
