/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import type { Browser } from '@sumo/browser-core/browser'
import {
  codePage,
  fillExpression,
  typeCode,
} from '../../src/phone-agent/code-page'

const PAGE = 'https://github.com/login/device'
const CODE = 'ABCD-1234'

/** The page's boxes after the expression ran in it. */
function fill(
  boxes: string[],
  address = PAGE,
  visibilityState = 'visible',
): string[] {
  const inputs = boxes.map((value) => ({ value, dispatchEvent: () => true }))
  const url = new URL(address)
  const run = new Function(
    'document',
    'location',
    'HTMLElement',
    fillExpression(CODE, 'https://github.com', '/login/device'),
  )
  const page = { querySelectorAll: () => inputs, activeElement: null }
  run({ ...page, visibilityState }, url, Object)
  return inputs.map((input) => input.value)
}

describe("the code on GitHub's page", () => {
  it('goes in one letter a box', () => {
    expect(fill(Array(9).fill(''))).toEqual([...CODE])
    expect(fill([''])).toEqual([CODE])
  })

  it('is not typed over what a person typed, nor in another form or page', () => {
    const started = ['Z', ...Array(8).fill('')]
    expect(fill(started)).toEqual(started)
    expect(fill(['', '', ''])).toEqual(['', '', ''])
    expect(fill([''], 'https://github.com/login')).toEqual([''])
    expect(fill([''], 'https://github.com.example/login/device')).toEqual([''])
  })

  it('goes to the page on screen, not to an old tab', () => {
    expect(fill([''], PAGE, 'hidden')).toEqual([''])
  })

  it('opens past the account page', () => {
    expect(codePage(PAGE)).toBe(`${PAGE}?skip_account_picker=true`)
  })

  it('is typed only into its own page, until the sign-in is done', async () => {
    const attached: unknown[] = []
    let signedIn = false
    const cdp = async (method: string, params?: Record<string, unknown>) => {
      if (method === 'Target.getTargets') {
        return {
          targetInfos: [
            { targetId: 'other', url: 'https://example.org/login/device' },
            { targetId: 'login', url: `https://github.com/login?to=${PAGE}` },
            { targetId: 'asleep', url: PAGE },
            { targetId: 'code', url: codePage(PAGE) },
          ],
        }
      }
      if (method === 'Target.attachToTarget') attached.push(params?.targetId)
      if (params?.targetId === 'asleep') return new Promise(() => undefined)
      return { sessionId: 's1' }
    }
    typeCode(
      { session: { cdp } } as unknown as Browser,
      { userCode: CODE, verificationUri: PAGE, expiresIn: 60 },
      () => signedIn,
    )
    await Bun.sleep(1200)
    expect(attached.filter((id) => id === 'code').length).toBeGreaterThan(1)
    signedIn = true
    const before = attached.length
    await Bun.sleep(700)
    expect(attached.filter((id) => id === 'asleep')).toHaveLength(1)
    expect(new Set(attached)).toEqual(new Set(['asleep', 'code']))
    expect(attached.length).toBe(before)
  })
})
