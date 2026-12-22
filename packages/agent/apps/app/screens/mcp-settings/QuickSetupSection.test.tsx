import { beforeAll, describe, expect, it, mock } from 'bun:test'
import { type ComponentProps, createElement, type FC } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

type MockButtonProps = ComponentProps<'button'> & {
  variant?: string
  size?: string
}

type TabsProps = ComponentProps<'div'> & {
  defaultValue?: string
  value?: string
}

mock.module('@/components/ui/button', () => ({
  Button: ({
    children,
    variant: _variant,
    size: _size,
    ...props
  }: MockButtonProps) =>
    createElement('button', { type: 'button', ...props }, children),
}))

mock.module('@/components/ui/tabs', () => ({
  Tabs: ({ children, defaultValue: _defaultValue, ...props }: TabsProps) =>
    createElement('div', props, children),
  TabsContent: ({ children, value: _value, ...props }: TabsProps) =>
    createElement('div', props, children),
  TabsList: ({ children, ...props }: ComponentProps<'div'>) =>
    createElement('div', props, children),
  TabsTrigger: ({ children, value: _value, ...props }: TabsProps) =>
    createElement('button', { type: 'button', ...props }, children),
}))

let QuickSetupSection: FC<{
  serverUrl: string | null
  mcpKey: string | null
}>
const KEY = `sumo_${'Q'.repeat(43)}`

beforeAll(async () => {
  QuickSetupSection = (await import('./QuickSetupSection')).QuickSetupSection
})

function render(serverUrl = 'http://127.0.0.1:9000/mcp'): string {
  return renderToStaticMarkup(
    createElement(QuickSetupSection, { serverUrl, mcpKey: KEY }),
  )
}

describe('QuickSetupSection', () => {
  it('renders Claude Code setup with the served MCP URL', () => {
    const html = render()

    expect(html).toContain(
      `claude mcp add --transport http sumo http://127.0.0.1:9000/mcp --header &quot;Authorization: Bearer ${KEY}&quot; --scope user`,
    )
  })

  it('renders Claude Desktop setup as an mcp-remote command wrapper', () => {
    const html = render()

    expect(html).toContain('Claude Desktop')
    expect(html).toContain('Add this block to')
    expect(html).toContain('claude_desktop_config.json')
    expect(html).toContain('&quot;command&quot;: &quot;npx&quot;')
    expect(html).toContain('&quot;mcp-remote&quot;')
    expect(html).toContain('http://127.0.0.1:9000/mcp')
    expect(html).toContain(`&quot;Authorization: Bearer ${KEY}&quot;`)

    const commandIndex = html.indexOf('&quot;command&quot;: &quot;npx&quot;')
    const desktopSnippet = html.slice(
      commandIndex,
      html.indexOf('Copy Claude Desktop setup', commandIndex),
    )
    expect(desktopSnippet).not.toContain(
      '&quot;url&quot;: &quot;http://127.0.0.1:9000/mcp&quot;',
    )
  })

  // Release-plan §1 "Ports and keys": the MCP port asks every client for the
  // key, so every snippet carries it.
  it('puts the key in every snippet', () => {
    const html = render()
    expect(html.split(`Bearer ${KEY}`).length - 1).toBeGreaterThanOrEqual(4)
    expect(html).toContain('http_headers = { Authorization = &quot;Bearer')
  })

  it('shows nothing until the key is known', () => {
    const html = renderToStaticMarkup(
      createElement(QuickSetupSection, {
        serverUrl: 'http://127.0.0.1:9000/mcp',
        mcpKey: null,
      }),
    )
    expect(html).toBe('')
  })
})
