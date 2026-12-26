/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Start Sumo with the computer: what the switch says when Windows keeps a Store
 * install's start off.
 */

import { describe, expect, it, mock } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readStartBlocked } from './sumo-link.helpers'

mock.module('@wxt-dev/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: async () => null,
      setValue: async () => {},
      watch: () => () => {},
    }),
  },
}))

const { StartRow, SUMO_LINK_START_TIP_MAC } = await import('./StartRow')

function render(start: boolean, blocked: boolean, tray = true, isMac = false) {
  const client = new QueryClient()
  client.setQueryData(['sumo-link-tray-on-close'], tray)
  client.setQueryData(['sumo-link-start-at-login'], start)
  client.setQueryData(['sumo-link-start-blocked'], blocked)
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(StartRow, { isMac }),
    ),
  )
}

/** The browser's pref: cleared, it asks Windows and writes the answer. */
function browser(blocked: boolean, windowsSays: () => boolean) {
  let value = blocked
  return {
    get: async () => value,
    clear: async () => {
      value = false
      setTimeout(() => {
        value = windowsSays()
      }, 5)
    },
  }
}

describe('StartRow', () => {
  it('follows the setting', () => {
    expect(render(true, false)).toContain('aria-checked="true"')
    expect(render(false, false)).toContain('aria-checked="false"')
    expect(render(true, false)).not.toContain('startup apps')
  })

  it('needs the tray, but on a Mac', () => {
    expect(render(true, false, false)).toBe('')
    expect(render(true, false, false, true)).toContain(SUMO_LINK_START_TIP_MAC)
  })

  it('shows off and the way out while Windows keeps it off', () => {
    const html = render(true, true)
    expect(html).toContain('aria-checked="false"')
    expect(html).toContain('Sumo is turned off in Windows startup apps.')
    expect(html).toContain('href="ms-settings:startupapps"')
  })

  it('says nothing of Windows when the user turned it off here', () => {
    expect(render(false, true)).not.toContain('startup apps')
  })
})

describe('readStartBlocked', () => {
  it('stays blocked while Windows keeps it off', async () => {
    expect(
      await readStartBlocked(
        browser(true, () => true),
        30,
      ),
    ).toBe(true)
  })

  it('is lifted once the user turned Sumo on in Windows', async () => {
    expect(
      await readStartBlocked(
        browser(true, () => false),
        30,
      ),
    ).toBe(false)
  })

  it('asks Windows nothing when it is not blocked', async () => {
    let asked = false
    const clear = async () => {
      asked = true
    }
    expect(await readStartBlocked({ get: async () => null, clear })).toBe(false)
    expect(asked).toBe(false)
  })
})
