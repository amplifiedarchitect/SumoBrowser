import { describe, expect, it } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { VisualRail } from './VisualRail'

describe('VisualRail', () => {
  it('renders the brand from the chromium-allowlisted icon path', () => {
    const html = renderToStaticMarkup(<VisualRail />)

    // A literal /icon/128.png keeps the chromium build allowlist happy; an
    // import would emit a new hashed asset and fail verify-chromium-build.ts.
    expect(html).toContain('src="/icon/128.png"')
    expect(html).toContain('Sumo')
    expect(html).toContain('agentic browser')
    expect(html).toContain('private-first')
    expect(html).toContain('Import your browser data')
    expect(html).toContain('Local-first. Private.')
  })
})
