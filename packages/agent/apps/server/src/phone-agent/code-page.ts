/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * GitHub's sign-in asks for a code on its own page, in one box for each letter: a phone's keyboard
 * pastes only the first one, and a code on the clipboard is in the way of the person's password.
 * So the code is typed into that page as soon as it shows, after a login too. The person still
 * presses GitHub's own buttons.
 */
import type { Browser } from '@sumo/browser-core/browser'
import { logger } from '../lib/logger'

const LOOK_EVERY_MS = 500

export interface DeviceCode {
  userCode: string
  verificationUri: string
  expiresIn: number
}

let watching: ReturnType<typeof setInterval> | undefined

/** The address to open: past GitHub's "which account" page, which a phone's browser rarely needs. */
export function codePage(verificationUri: string): string {
  const url = new URL(verificationUri)
  url.searchParams.set('skip_account_picker', 'true')
  return url.href
}

/** Types the code whenever its page is open and empty, until the sign-in is done or runs out. */
export function typeCode(
  browser: Browser,
  { userCode, verificationUri, expiresIn }: DeviceCode,
  signedIn: () => boolean,
): void {
  clearInterval(watching)
  const { origin, pathname } = new URL(verificationUri)
  const until = Date.now() + expiresIn * 1000
  const cdp = browser.session.cdp.bind(browser.session)
  const expression = fillExpression(userCode, origin, pathname)

  const typeIn = async (targetId: string) => {
    const { sessionId } = (await cdp('Target.attachToTarget', {
      targetId,
      flatten: true,
    })) as { sessionId: string }
    try {
      await cdp('Runtime.evaluate', { expression }, sessionId)
    } finally {
      await cdp('Target.detachFromTarget', { sessionId })
    }
  }

  // Each page by itself: an old tab on the same address may be asleep and never answer.
  const asked = new Set<string>()
  const timer = setInterval(async () => {
    if (signedIn() || Date.now() > until) return clearInterval(timer)
    try {
      const { targetInfos } = (await cdp('Target.getTargets')) as {
        targetInfos: { targetId: string; url: string }[]
      }
      for (const { targetId, url } of targetInfos) {
        if (asked.has(targetId) || !isPage(url, origin, pathname)) continue
        asked.add(targetId)
        typeIn(targetId)
          .catch(notTyped)
          .finally(() => asked.delete(targetId))
      }
    } catch (error) {
      notTyped(error)
    }
  }, LOOK_EVERY_MS)
  watching = timer
}

function notTyped(error: unknown): void {
  logger.warn('The sign-in code could not be typed', {
    error: error instanceof Error ? error.message : String(error),
  })
}

function isPage(address: string, origin: string, pathname: string): boolean {
  if (!URL.canParse(address)) return false
  const url = new URL(address)
  return url.origin === origin && url.pathname === pathname
}

/** Run in the page: one letter in each box, on screen only, and nothing where somebody typed. */
export function fillExpression(
  code: string,
  origin: string,
  pathname: string,
): string {
  return `(${fillBoxes})(${[code, origin, pathname].map((s) => JSON.stringify(s)).join(', ')})`
}

function fillBoxes(code: string, origin: string, pathname: string): void {
  if (location.origin !== origin || location.pathname !== pathname) return
  if (document.visibilityState !== 'visible') return
  const boxes = document.querySelectorAll<HTMLInputElement>(
    'input[name^="user-code"]',
  )
  if (boxes[0]?.value !== '') return
  if (boxes.length !== 1 && boxes.length !== code.length) return
  boxes.forEach((box, i) => {
    box.value = boxes.length === 1 ? code : code[i]
    box.dispatchEvent(new Event('input', { bubbles: true }))
    box.dispatchEvent(new Event('change', { bubbles: true }))
  })
  // No keyboard over GitHub's button.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur()
  }
}
