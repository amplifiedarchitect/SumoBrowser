import { beforeAll, describe, expect, it, mock } from 'bun:test'
import { createElement, type FC } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// The sections are stubbed so this exercises the page's own composition.
mock.module('./MCPServerHeader', () => ({
  MCPServerHeader: () => createElement('div', null, 'server-header'),
}))

mock.module('./IntegrationsSection', () => ({
  IntegrationsSection: () => createElement('div', null, 'integrations'),
}))

mock.module('./MCPToolsSection', () => ({
  MCPToolsSection: () => createElement('div', null, 'tools'),
}))

mock.module('@/lib/sumo/helpers', () => ({
  getMcpServerUrl: async () => 'http://127.0.0.1:9200/mcp',
}))

let MCPSettingsPage: FC

beforeAll(async () => {
  MCPSettingsPage = (await import('./MCPSettingsPage')).MCPSettingsPage
})

describe('MCPSettingsPage', () => {
  it('composes the header, integrations and tools in order', () => {
    const html = renderToStaticMarkup(createElement(MCPSettingsPage))

    const headerIndex = html.indexOf('server-header')
    const integrationsIndex = html.indexOf('integrations')
    const toolsIndex = html.indexOf('tools')
    expect(headerIndex).toBeGreaterThan(-1)
    expect(integrationsIndex).toBeGreaterThan(headerIndex)
    expect(toolsIndex).toBeGreaterThan(integrationsIndex)
  })

  it('shows no BrowserClaw promotion (Sumo)', () => {
    const html = renderToStaticMarkup(createElement(MCPSettingsPage))

    expect(html).not.toContain('BrowserClaw')
    expect(html).not.toContain('browserclaw.ai')
  })
})
