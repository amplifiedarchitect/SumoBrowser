/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the PC's setting for the folder phone chats work in.
 */

import { describe, expect, it } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PhoneFolderRow, type PhoneFolderSetting } from './PhoneFolderRow'

function render(setting: PhoneFolderSetting) {
  const client = new QueryClient()
  client.setQueryData(['sumo-phone-folder'], setting)
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(PhoneFolderRow),
    ),
  )
}

describe('PhoneFolderRow (D2)', () => {
  it('is off with no folder by default', () => {
    const html = render({ enabled: false, path: null })
    expect(html).toContain('Folder for phone chats')
    expect(html).toContain('aria-checked="false"')
    expect(html).not.toContain('sumo-phone-folder-path')
  })

  it('shows the chosen folder with a way to change it', () => {
    const html = render({ enabled: true, path: 'D:\\Work\\phone' })
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('D:\\Work\\phone')
    expect(html).toContain('Change folder')
  })
})
