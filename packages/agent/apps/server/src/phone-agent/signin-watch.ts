/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * ChatGPT's sign-in ends by sending the person's browser to http://127.0.0.1:1455/auth/callback
 * with the code. On the desktop a small server answers there; the phone has no listener (SumoLink's
 * rules), so the tab itself is watched: when it goes to that address, the code is taken from it and
 * the tab is closed. The code is of use only to this agent, which holds the sign-in's secret (PKCE).
 */
import type { Browser } from '@sumo/browser-core/browser'
import { OAUTH_CALLBACK_URL } from '@sumo/shared/constants/sign-in'
import { TIMEOUTS } from '@sumo/shared/constants/timeouts'
import type { OAuthTokenManager } from '../lib/clients/oauth/token-manager'
import { logger } from '../lib/logger'
import { sendEvent } from './bridge'

const LOOK_EVERY_MS = 400

let watching: ReturnType<typeof setInterval> | undefined

export function watchSignIn(
  browser: Browser,
  tokenManager: OAuthTokenManager,
): void {
  clearInterval(watching)
  const until = Date.now() + TIMEOUTS.OAUTH_FLOW_TTL
  let looking = false
  const timer = setInterval(async () => {
    if (Date.now() > until) return clearInterval(timer)
    if (looking) return
    looking = true
    try {
      const { targetInfos } = (await browser.session.cdp(
        'Target.getTargets',
        {},
      )) as { targetInfos: { targetId: string; url: string }[] }
      const tab = targetInfos.find((target) =>
        target.url.startsWith(OAUTH_CALLBACK_URL),
      )
      if (!tab) return
      clearInterval(timer)
      void browser.session
        .cdp('Target.closeTarget', { targetId: tab.targetId })
        .catch(() => undefined)
      await finish(new URL(tab.url).searchParams, tokenManager)
    } catch (error) {
      logger.warn('Looking for the end of the sign-in failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    } finally {
      looking = false
    }
  }, LOOK_EVERY_MS)
  watching = timer
}

/** The saved sign-in is told by the token store ('tokens'); a refused one here. */
async function finish(
  answer: URLSearchParams,
  tokenManager: OAuthTokenManager,
): Promise<void> {
  const code = answer.get('code')
  const state = answer.get('state')
  try {
    if (!code || !state) {
      throw new Error(
        answer.get('error_description') ?? 'The sign-in was not completed',
      )
    }
    await tokenManager.handleCallback(
      code,
      state,
      answer.get('client_id') ?? undefined,
    )
  } catch (error) {
    sendEvent('signin-failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
