/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { OAuthCallbackServer } from '../lib/clients/oauth/callback-server'
import {
  type OAuthRegistration,
  type OAuthStatus,
  type OAuthTokenManager,
  OAuthTokenManager as OAuthTokenManagerImpl,
  type OAuthTokenStore,
  SIGNED_OUT,
  type StoredOAuthTokens,
  signedOut,
} from '../lib/clients/oauth/token-manager'
/**
 * lib/clients/oauth/index.ts for the phone's agent: the desktop's own OAuthTokenManager (its
 * ChatGPT and GitHub Copilot sign-ins, refresh included) on a store that keeps the
 * tokens in memory and hands every change to the phone app, which keeps them encrypted with
 * Android Keystore and gives them back at the next start. Nothing listens: ChatGPT's redirect to
 * 127.0.0.1:1455 is read from the tab it happens in (signin-watch.ts). The phone build puts this module in place of
 * lib/clients/oauth/index.ts (scripts/build/phone-agent.ts).
 */
import type { SumoDatabase } from '../lib/db'

export type TokensChanged = (
  provider: string,
  tokens: StoredOAuthTokens | null,
) => void

/** The tokens of each provider, in memory; every change goes to the phone app. */
export class PhoneTokenStore implements OAuthTokenStore {
  private readonly tokens = new Map<string, StoredOAuthTokens>()

  constructor(private readonly changed: TokensChanged) {}

  /** What the phone app kept from before: no change is reported for it. */
  seed(provider: string, tokens: StoredOAuthTokens | null): void {
    if (tokens) this.tokens.set(provider, tokens)
    else this.tokens.delete(provider)
  }

  upsertTokens(
    _sumoId: string,
    provider: string,
    tokens: StoredOAuthTokens,
  ): void {
    this.tokens.set(provider, tokens)
    this.changed(provider, tokens)
  }

  getTokens(_sumoId: string, provider: string): StoredOAuthTokens | null {
    const kept = this.tokens.get(provider)
    return kept?.accessToken ? kept : null
  }

  deleteTokens(sumoId: string, provider: string): void {
    const registration = this.getRegistration(sumoId, provider)
    if (registration) {
      this.upsertTokens(sumoId, provider, signedOut(registration))
      return
    }
    this.tokens.delete(provider)
    this.changed(provider, null)
  }

  getRegistration(_sumoId: string, provider: string): OAuthRegistration | null {
    return this.tokens.get(provider)?.registration ?? null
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

  getStatus(_sumoId: string, provider: string): OAuthStatus {
    const tokens = this.getTokens(_sumoId, provider)
    return {
      authenticated: tokens !== null,
      email: tokens?.email,
      provider,
    }
  }
}

/** No callback server on a phone: the redirect is read from its tab (signin-watch.ts). */
const noCallbackServer = {
  ensureRunning: async () => undefined,
  stop: () => undefined,
  isRunning: () => false,
  setTokenManager: () => undefined,
} as unknown as OAuthCallbackServer

let tokenManager: OAuthTokenManager | null = null

/** The phone's token manager on its own store (main.ts). */
export function initializePhoneOAuth(
  store: PhoneTokenStore,
  sumoId: string,
): OAuthTokenManager {
  tokenManager = new OAuthTokenManagerImpl(store, sumoId, noCallbackServer)
  return tokenManager
}

/** The desktop's entry: never called on the phone, whose tokens are not in the database. */
export function initializeOAuth(_db: SumoDatabase, _sumoId: string): never {
  throw new Error(
    'The phone keeps sign-ins in Android Keystore, not the database',
  )
}

export function getOAuthTokenManager(): OAuthTokenManager | null {
  return tokenManager
}

export function shutdownOAuth(): void {
  tokenManager = null
}
