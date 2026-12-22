import { describe, expect, it } from 'bun:test'
import { toolOutputView, toolScript, toolSummary } from './nerd-tool.helpers'

describe('Sumo: Nerd mode tool calls', () => {
  it('sums up a script by its first line', () => {
    const input = { code: '\n  const board = await page.read()\nreturn 1' }
    expect(toolSummary(input)).toBe('const board = await page.read()')
    expect(toolScript(input)).toBe(input.code)
  })

  it('sums up other input by its fields', () => {
    expect(toolSummary({ page: 3, action: { key: 'ArrowLeft' } })).toBe(
      'page: 3, action: {"key":"ArrowLeft"}',
    )
    expect(toolScript({ page: 3 })).toBeUndefined()
    expect(toolSummary({ text: 'x'.repeat(200) })).toHaveLength(80)
  })

  it('reads an MCP result into text and images', () => {
    expect(
      toolOutputView({
        content: [
          { type: 'text', text: 'Screenshot of play2048.co, 21:30' },
          { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' },
        ],
      }),
    ).toEqual({
      texts: ['Screenshot of play2048.co, 21:30'],
      images: ['data:image/jpeg;base64,AAAA'],
      isError: false,
    })
    expect(
      toolOutputView({ content: [{ type: 'text', text: 'no' }], isError: true })
        .isError,
    ).toBe(true)
  })

  it('keeps any other output whole', () => {
    expect(toolOutputView('done').texts).toEqual(['done'])
    expect(toolOutputView({ score: 1004 }).other).toEqual({ score: 1004 })
    expect(toolOutputView(undefined).texts).toEqual([])
  })
})
