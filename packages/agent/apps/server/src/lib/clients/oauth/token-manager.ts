/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { OAUTH_CALLBACK_URL } from '@sumo/shared/constants/sign-in'
import { TIMEOUTS } from '@sumo/shared/constants/timeouts'
import { logger } from '../../logger'
import type { OAuthCallbackServer } from './callback-server'
import { verifyIdToken } from './id-token'
import { getOAuthProvider, type OAuthProviderConfig } from './providers'

/**
 * What a provider that registers each person's copy of Sumo (ChatGPT) gave
 * this one. It outlives a sign-out: the next sign-in uses the same id.
 */
export interface OAuthRegistration {
  /** This computer or phone, a random name of its own. */
  hostId: string
  /** The id issued at the first sign-in. */
  clientId?: string
  /** Who signed in with it. */
  subject?: string
  email?: string
  /** Tells the provider whose sign-in is renewed; gone after a sign-out. */
  idToken?: string
  /** They signed in without letting Sumo use their plan: ask again. */
  planRefused?: boolean
}

export interface StoredOAuthTokens {
  accessToken: string
  refreshToken: string
  expiresAt: number
  email?: string
  accountId?: string
  registration?: OAuthRegistration
}

/** A provider's row with nobody signed in. */
export const SIGNED_OUT: Readonly<StoredOAuthTokens> = {
  accessToken: '',
  refreshToken: '',
  expiresAt: 0,
}

/** What stays of a sign-in after a sign-out: the registration, not the person's token. */
export function signedOut(registration: OAuthRegistration): StoredOAuthTokens {
  return {
    ...SIGNED_OUT,
    registration: { ...registration, idToken: undefined },
  }
}

export interface OAuthStatus {
  authenticated: boolean
  email?: string
  provider: string
}

export interface OAuthTokenStore {
  upsertTokens(
    sumoId: string,
    provider: string,
    tokens: StoredOAuthTokens,
  ): void
  getTokens(sumoId: string, provider: string): StoredOAuthTokens | null
  /** Signs out; a registration stays. */
  deleteTokens(sumoId: string, provider: string): void
  getRegistration(sumoId: string, provider: string): OAuthRegistration | null
  saveRegistration(
    sumoId: string,
    provider: string,
    registration: OAuthRegistration,
  ): void
  getStatus(sumoId: string, provider: string): OAuthStatus
}

interface PendingOAuthFlow {
  provider: string
  codeVerifier: string
  state: string
  nonce: string
  /** The issued id this sign-in uses; none on the first one. */
  clientId?: string
  redirectBackUrl?: string
  createdAt: number
}

interface OAuthTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
  id_token?: string
  scope?: string
}

export interface DeviceCodeResult {
  userCode: string
  verificationUri: string
  expiresIn: number
}

interface DeviceCodeResponse {
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete?: string
  expires_in: number
  interval: number
}

interface DeviceCodeTokenPollResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  error?: string
  interval?: number
}

export class OAuthTokenManager {
  private readonly pendingFlows = new Map<string, PendingOAuthFlow>()
  private readonly refreshLocks = new Map<
    string,
    Promise<StoredOAuthTokens | null>
  >()

  constructor(
    private readonly store: OAuthTokenStore,
    private readonly sumoId: string,
    private readonly callbackServer: OAuthCallbackServer,
  ) {}

  // --- PKCE flow (ChatGPT) ---

  async generateAuthorizationUrl(
    providerId: string,
    redirectBackUrl?: string,
  ): Promise<string> {
    // Lazily start callback server — only needed for PKCE flow
    await this.callbackServer.ensureRunning()

    const provider = getOAuthProvider(providerId)
    if (!provider) throw new Error(`Unknown OAuth provider: ${providerId}`)

    const codeVerifier = generateCodeVerifier()
    const codeChallenge = await generateCodeChallenge(codeVerifier)
    const state = generateRandomState()
    const nonce = generateRandomState()
    const registration = provider.registration
      ? this.registrationFor(providerId)
      : undefined

    this.pendingFlows.set(state, {
      provider: providerId,
      codeVerifier,
      state,
      nonce,
      clientId: registration?.clientId,
      redirectBackUrl,
      createdAt: Date.now(),
    })
    this.cleanExpiredFlows()

    const params = new URLSearchParams({
      response_type: 'code',
      client_id: registration?.clientId ?? provider.clientId,
      redirect_uri: OAUTH_CALLBACK_URL,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      scope: provider.scopes.join(' '),
      state,
    })
    if (provider.registration && registration) {
      params.set('nonce', nonce)
      params.set('resource', provider.registration.resource)
      params.set('ext_agent_host_id', registration.hostId)
      if (!registration.clientId) {
        params.set('agent_name_hint', provider.registration.appName)
      }
      if (registration.idToken)
        params.set('id_token_hint', registration.idToken)
      if (registration.email) params.set('login_hint', registration.email)
      if (registration.planRefused) params.set('prompt', 'consent')
    }

    return `${provider.authEndpoint}?${params.toString()}`
  }

  /**
   * This copy's registration, its host id kept before the first sign-in. An id
   * whose last sign-in never came back is left: the person may have removed
   * Sumo at the provider, which then shows an error page and never answers.
   */
  private registrationFor(providerId: string): OAuthRegistration {
    const kept = this.store.getRegistration(this.sumoId, providerId)
    const unanswered =
      kept?.clientId !== undefined &&
      [...this.pendingFlows.values()].some(
        (flow) =>
          flow.provider === providerId && flow.clientId === kept.clientId,
      )
    if (kept && !unanswered) return kept
    const fresh = { hostId: kept?.hostId ?? `urn:uuid:${crypto.randomUUID()}` }
    this.store.saveRegistration(this.sumoId, providerId, fresh)
    return fresh
  }

  /** `issuedClientId`: the id a first sign-in answers with, beside the code. */
  async handleCallback(
    code: string,
    state: string,
    issuedClientId?: string,
  ): Promise<{ tokens: StoredOAuthTokens; redirectBackUrl?: string }> {
    const flow = this.pendingFlows.get(state)
    if (!flow) throw new Error('Invalid or expired OAuth state')
    if (Date.now() - flow.createdAt > TIMEOUTS.OAUTH_FLOW_TTL) {
      this.pendingFlows.delete(state)
      throw new Error('OAuth flow expired. Please try again.')
    }

    const provider = getOAuthProvider(flow.provider)
    if (!provider) throw new Error(`Unknown OAuth provider: ${flow.provider}`)

    const clientId = this.settleClientId(provider, flow, issuedClientId)
    const tokenResponse = await fetch(provider.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: OAUTH_CALLBACK_URL,
        code_verifier: flow.codeVerifier,
        ...(provider.registration && {
          resource: provider.registration.resource,
        }),
      }),
    })

    // The code is spent, whatever comes next.
    this.pendingFlows.delete(state)
    this.stopCallbackIfIdle()

    if (!tokenResponse.ok) {
      const error = await tokenResponse.text()
      logger.error('OAuth token exchange failed', {
        status: tokenResponse.status,
        error,
      })
      throw new Error(`Token exchange failed: ${tokenResponse.status}`)
    }

    const data = (await tokenResponse.json()) as OAuthTokenResponse
    if (!data.refresh_token) {
      logger.warn(
        'OAuth token response missing refresh_token — token refresh will not be available',
        {
          provider: flow.provider,
        },
      )
    }
    const registration = provider.registration
      ? await this.confirmRegistration(provider, flow, clientId, data)
      : undefined

    const tokens: StoredOAuthTokens = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? '',
      expiresAt: Date.now() + data.expires_in * 1000,
      email: registration?.email,
      registration,
    }

    this.store.upsertTokens(this.sumoId, flow.provider, tokens)

    logger.info('OAuth authentication successful', {
      provider: flow.provider,
    })

    return { tokens, redirectBackUrl: flow.redirectBackUrl }
  }

  /** The id to finish this sign-in with; a newly issued one is kept at once. */
  private settleClientId(
    provider: OAuthProviderConfig,
    flow: PendingOAuthFlow,
    issued: string | undefined,
  ): string {
    if (!provider.registration) return provider.clientId
    if (flow.clientId) {
      if (issued && issued !== flow.clientId) {
        throw new Error('The response was for a different Sumo registration')
      }
      return flow.clientId
    }
    if (!issued || issued === provider.clientId) {
      throw new Error(`${provider.name} could not register Sumo. Try again.`)
    }
    const { hostId } = this.registrationFor(flow.provider)
    this.store.saveRegistration(this.sumoId, flow.provider, {
      hostId,
      clientId: issued,
    })
    return issued
  }

  /** Checks who signed in and that Sumo may use their plan. */
  private async confirmRegistration(
    provider: OAuthProviderConfig,
    flow: PendingOAuthFlow,
    clientId: string,
    data: OAuthTokenResponse,
  ): Promise<OAuthRegistration> {
    const rules = provider.registration
    const kept = this.store.getRegistration(this.sumoId, flow.provider)
    if (!rules || !kept) throw new Error('Sumo is not registered')
    const { subject, email } = await verifyIdToken(data.id_token ?? '', {
      issuer: rules.issuer,
      jwksEndpoint: rules.jwksEndpoint,
      clientId,
      nonce: flow.nonce,
    })
    if (kept.subject && kept.subject !== subject) {
      // The id belongs to the other account: this one gets its own next time.
      this.store.saveRegistration(this.sumoId, flow.provider, {
        hostId: kept.hostId,
      })
      throw new Error(
        `This is a different ${provider.name} account. Sign in again to use it.`,
      )
    }
    const confirmed: OAuthRegistration = {
      hostId: kept.hostId,
      clientId,
      subject,
      email,
      idToken: data.id_token,
    }
    if (!data.scope?.split(' ').includes(rules.planScope)) {
      this.store.saveRegistration(this.sumoId, flow.provider, {
        ...confirmed,
        planRefused: true,
      })
      throw new Error(
        `${provider.name} did not authorize Sumo to use your plan. Sign in again and grant access.`,
      )
    }
    return confirmed
  }

  // --- Device Code flow (GitHub Copilot) ---

  private readonly activeDeviceFlows = new Set<string>()

  async startDeviceCodeFlow(providerId: string): Promise<DeviceCodeResult> {
    const provider = getOAuthProvider(providerId)
    if (!provider) throw new Error(`Unknown OAuth provider: ${providerId}`)

    // Cancel any existing flow — user may be retrying
    this.activeDeviceFlows.delete(providerId)

    const response = await fetch(provider.authEndpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: provider.clientId,
        scope: provider.scopes.join(' '),
      }),
    })

    // Detect WAF/captcha responses (HTML instead of JSON)
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.includes('application/json')) {
      throw new Error(
        'Authentication service temporarily unavailable. Please try again in a few minutes.',
      )
    }

    if (!response.ok) {
      throw new Error(`Failed to request device code: ${response.status}`)
    }

    const data = (await response.json()) as DeviceCodeResponse

    // Some providers return 200 with an error payload
    const dataObj = data as unknown as Record<string, unknown>
    if ('error' in dataObj) {
      throw new Error(`Device code error: ${dataObj.error}`)
    }
    if (!data.device_code || !data.user_code) {
      throw new Error('Invalid device code response')
    }

    // Start background polling with error handling
    this.activeDeviceFlows.add(providerId)
    this.pollDeviceCode(
      providerId,
      provider,
      data.device_code,
      data.interval,
      data.expires_in,
    ).finally(() => this.activeDeviceFlows.delete(providerId))

    return {
      userCode: data.user_code,
      verificationUri: data.verification_uri_complete ?? data.verification_uri,
      expiresIn: data.expires_in,
    }
  }

  private async pollDeviceCode(
    providerId: string,
    provider: OAuthProviderConfig,
    deviceCode: string,
    initialInterval: number,
    expiresIn: number,
  ): Promise<void> {
    let interval = initialInterval
    const deadline = Date.now() + expiresIn * 1000

    while (Date.now() < deadline) {
      await sleep(interval * 1000 + TIMEOUTS.DEVICE_CODE_POLL_SAFETY_MARGIN)

      try {
        const response = await fetch(provider.tokenEndpoint, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            client_id: provider.clientId,
            device_code: deviceCode,
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          }),
        })

        // WAF returned HTML instead of JSON — retry later
        const ct = response.headers.get('content-type') ?? ''
        if (!ct.includes('application/json')) {
          logger.warn('WAF blocked poll request, retrying', {
            provider: providerId,
          })
          continue
        }

        const data = (await response.json()) as DeviceCodeTokenPollResponse

        // Token received — store and return
        if (data.access_token) {
          const tokens: StoredOAuthTokens = {
            accessToken: data.access_token,
            refreshToken: data.refresh_token ?? '',
            expiresAt: data.expires_in
              ? Date.now() + data.expires_in * 1000
              : 0,
            email: undefined,
            accountId: undefined,
          }
          this.store.upsertTokens(this.sumoId, providerId, tokens)
          logger.info('Device code OAuth successful', { provider: providerId })
          return
        }

        // Handle polling errors per RFC 8628
        if (data.error === 'authorization_pending') continue
        if (data.error === 'slow_down') {
          interval = (data.interval ?? interval) + 5
          continue
        }
        if (data.error === 'expired_token' || data.error === 'access_denied') {
          logger.warn('Device code flow ended', {
            provider: providerId,
            error: data.error,
          })
          return
        }

        logger.warn('Unexpected device code poll response', {
          provider: providerId,
          error: data.error,
        })
        return
      } catch (err) {
        // Transient network error — loop continues to retry
        logger.warn('Device code poll request failed, retrying', {
          provider: providerId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    logger.warn('Device code flow timed out', { provider: providerId })
  }

  // --- Token refresh ---

  async refreshIfExpired(provider: string): Promise<StoredOAuthTokens | null> {
    const tokens = this.getTokens(provider)
    if (!tokens) return null

    // GitHub Copilot tokens never expire (expiresAt = 0)
    if (tokens.expiresAt === 0) return tokens

    if (Date.now() < tokens.expiresAt - TIMEOUTS.OAUTH_TOKEN_EXPIRY_BUFFER) {
      return tokens
    }

    const existing = this.refreshLocks.get(provider)
    if (existing) return existing

    const refreshPromise = this.executeRefresh(provider, tokens)
    this.refreshLocks.set(provider, refreshPromise)

    try {
      return await refreshPromise
    } finally {
      this.refreshLocks.delete(provider)
    }
  }

  private async executeRefresh(
    provider: string,
    tokens: StoredOAuthTokens,
  ): Promise<StoredOAuthTokens> {
    if (!tokens.refreshToken) {
      this.store.deleteTokens(this.sumoId, provider)
      throw new Error(
        `${provider} session expired (no refresh token). Please sign in again.`,
      )
    }

    const providerConfig = getOAuthProvider(provider)
    if (!providerConfig) {
      throw new Error(`Unknown OAuth provider: ${provider}`)
    }

    logger.debug('Refreshing OAuth token', { provider })

    const response = await fetch(providerConfig.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: tokens.registration?.clientId ?? providerConfig.clientId,
        refresh_token: tokens.refreshToken,
        ...(providerConfig.registration && {
          resource: providerConfig.registration.resource,
        }),
      }),
    })

    if (!response.ok) {
      logger.error('OAuth token refresh failed', {
        provider,
        status: response.status,
      })
      const providerName = providerConfig.name
      // The provider's own trouble does not end the sign-in.
      if (response.status >= 500 || response.status === 429) {
        throw new Error(
          `${providerName} could not refresh your sign-in (${response.status}). Try again in a minute.`,
        )
      }
      this.store.deleteTokens(this.sumoId, provider)
      throw new Error(`${providerName} session expired. Please sign in again.`)
    }

    const data = (await response.json()) as OAuthTokenResponse

    const refreshed: StoredOAuthTokens = {
      ...tokens,
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? tokens.refreshToken,
      expiresAt: Date.now() + data.expires_in * 1000,
      ...(tokens.registration && {
        registration: {
          ...tokens.registration,
          idToken: data.id_token ?? tokens.registration.idToken,
        },
      }),
    }

    this.store.upsertTokens(this.sumoId, provider, refreshed)
    return refreshed
  }

  // --- Shared ---

  // Store tokens provided by the extension (client-side auth flow)
  storeTokens(
    provider: string,
    params: { accessToken: string; refreshToken: string; expiresIn: number },
  ): void {
    const tokens: StoredOAuthTokens = {
      accessToken: params.accessToken,
      refreshToken: params.refreshToken,
      expiresAt: params.expiresIn ? Date.now() + params.expiresIn * 1000 : 0,
      email: undefined,
      accountId: undefined,
    }
    this.store.upsertTokens(this.sumoId, provider, tokens)
  }

  getTokens(provider: string): StoredOAuthTokens | null {
    const tokens = this.store.getTokens(this.sumoId, provider)
    // Tokens without Sumo's own client registration do not work: signed out.
    const needsOwnId = getOAuthProvider(provider)?.registration !== undefined
    return needsOwnId && !tokens?.registration?.clientId ? null : tokens
  }

  getStatus(provider: string): OAuthStatus {
    return this.getTokens(provider)
      ? this.store.getStatus(this.sumoId, provider)
      : { authenticated: false, email: undefined, provider }
  }

  /** Ends the sign-in here and, where the provider can, there too. */
  async signOut(provider: string): Promise<void> {
    const tokens = this.getTokens(provider)
    this.store.deleteTokens(this.sumoId, provider)
    const endpoint =
      getOAuthProvider(provider)?.registration?.revocationEndpoint
    if (!endpoint || !tokens?.refreshToken || !tokens.registration?.clientId) {
      return
    }
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          token: tokens.refreshToken,
          token_type_hint: 'refresh_token',
          client_id: tokens.registration.clientId,
        }),
        signal: AbortSignal.timeout(TIMEOUTS.OAUTH_REVOKE),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
    } catch (error) {
      logger.warn('The provider did not confirm the sign-out', {
        provider,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  stopCallbackServer(): void {
    this.callbackServer.stop()
  }

  private stopCallbackIfIdle(): void {
    const hasPkceFlows = this.pendingFlows.size > 0
    if (!hasPkceFlows) {
      this.callbackServer.stop()
    }
  }

  private cleanExpiredFlows(): void {
    const now = Date.now()
    for (const [state, flow] of this.pendingFlows) {
      if (now - flow.createdAt > TIMEOUTS.OAUTH_FLOW_TTL) {
        this.pendingFlows.delete(state)
      }
    }
  }
}

function generateCodeVerifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return base64UrlEncode(bytes)
}

async function generateCodeChallenge(verifier: string): Promise<string> {
  const encoder = new TextEncoder()
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier))
  return base64UrlEncode(new Uint8Array(digest))
}

function generateRandomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return base64UrlEncode(bytes)
}

function base64UrlEncode(bytes: Uint8Array): string {
  const base64 = btoa(String.fromCharCode(...bytes))
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
