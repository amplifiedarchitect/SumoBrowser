/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { SIGN_IN_CLIENT_IDS } from '@sumo/shared/constants/sign-in'
import { EXTERNAL_URLS } from '@sumo/shared/constants/urls'

const CHATGPT_PROVIDER_DISPLAY_NAME = 'ChatGPT'
const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct'

/**
 * Sign in with ChatGPT for open-source apps on the person's own computer
 * (developers.openai.com/siwc/token-sharing-open-source): the first sign-in
 * starts with `clientId`, under the app's own name, and answers with an id for
 * this person, which every later step uses.
 */
export interface OAuthRegistrationConfig {
  /** The name the person sees and approves. */
  appName: string
  resource: string
  issuer: string
  jwksEndpoint: string
  revocationEndpoint: string
  /** Without this one granted, their plan cannot be used. */
  planScope: string
}

export interface OAuthProviderConfig {
  id: string
  name: string
  clientId: string
  authEndpoint: string
  tokenEndpoint: string
  scopes: string[]
  /** The provider gives each person's copy of Sumo its own client id. */
  registration?: OAuthRegistrationConfig
  upstreamLLMProvider: string
  authFlow?: 'pkce' | 'device-code'
}

const OAUTH_PROVIDERS: Record<string, OAuthProviderConfig> = {
  'chatgpt-pro': {
    id: 'chatgpt-pro',
    name: CHATGPT_PROVIDER_DISPLAY_NAME,
    clientId: SIGN_IN_CLIENT_IDS.CHATGPT_REGISTRATION,
    authEndpoint: EXTERNAL_URLS.OPENAI_AUTH,
    tokenEndpoint: EXTERNAL_URLS.OPENAI_TOKEN,
    scopes: [
      'openid',
      'profile',
      'email',
      'offline_access',
      'resource.invoke',
      CHATGPT_PLAN_SCOPE,
    ],
    registration: {
      appName: 'Sumo',
      resource: EXTERNAL_URLS.OPENAI_API,
      issuer: EXTERNAL_URLS.OPENAI_ISSUER,
      jwksEndpoint: EXTERNAL_URLS.OPENAI_JWKS,
      revocationEndpoint: EXTERNAL_URLS.OPENAI_REVOKE,
      planScope: CHATGPT_PLAN_SCOPE,
    },
    upstreamLLMProvider: 'openai',
  },
  'github-copilot': {
    id: 'github-copilot',
    name: 'GitHub Copilot',
    clientId: SIGN_IN_CLIENT_IDS.GITHUB_COPILOT,
    authEndpoint: EXTERNAL_URLS.GITHUB_DEVICE_CODE,
    tokenEndpoint: EXTERNAL_URLS.GITHUB_OAUTH_TOKEN,
    scopes: ['read:user'],
    upstreamLLMProvider: 'github-copilot',
    authFlow: 'device-code',
  },
}

export function getOAuthProvider(
  providerId: string,
): OAuthProviderConfig | undefined {
  return OAUTH_PROVIDERS[providerId]
}
