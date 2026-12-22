/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { OAUTH_CALLBACK_PORT } from './ports'

/** Who Sumo says it is when a person signs in to a provider. Public ids, no secrets. */
export const SIGN_IN_CLIENT_IDS = {
  /** OpenAI's entry for an open-source app that is not registered yet: each person gets an id of their own. */
  CHATGPT_REGISTRATION: 'dynamic_agent_client',
  GITHUB_COPILOT: 'Ov23liuATl7LEZWhoXFb',
} as const

/** Where ChatGPT's sign-in ends, on the person's own computer or phone. OpenAI takes 127.0.0.1, not localhost. */
export const OAUTH_CALLBACK_URL = `http://127.0.0.1:${OAUTH_CALLBACK_PORT}/auth/callback`
