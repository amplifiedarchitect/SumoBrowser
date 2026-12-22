/**
 * Sumo: Nerd mode shows each tool call whole. These read a call's input into
 * one line for its row, and its output into text, images and anything else.
 */

const SUMMARY_MAX = 80

function clip(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > SUMMARY_MAX ? `${line.slice(0, SUMMARY_MAX - 1)}…` : line
}

/** The row's one line: a script's first line, or the input's fields. */
export function toolSummary(input: Record<string, unknown>): string {
  const code = input.code ?? input.script
  if (typeof code === 'string') {
    const first = code.split('\n').find((line) => line.trim().length > 0)
    return first ? clip(first) : ''
  }
  const fields = Object.entries(input)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) =>
      typeof value === 'object'
        ? `${key}: ${JSON.stringify(value)}`
        : `${key}: ${String(value)}`,
    )
  return clip(fields.join(', '))
}

/** The script a tool ran, for a code block; undefined when it ran none. */
export function toolScript(input: Record<string, unknown>): string | undefined {
  const code = input.code ?? input.script
  return typeof code === 'string' ? code : undefined
}

export interface ToolOutputView {
  texts: string[]
  /** data: URLs, shown scaled (never cropped). */
  images: string[]
  /** Any other output, shown as JSON. */
  other?: unknown
  isError: boolean
}

interface McpPart {
  type?: string
  text?: string
  data?: string
  mimeType?: string
}

/** An MCP result ({ content: [...] }), a string, or anything else. */
export function toolOutputView(output: unknown): ToolOutputView {
  if (output === undefined || output === null) {
    return { texts: [], images: [], isError: false }
  }
  if (typeof output === 'string') {
    return { texts: [output], images: [], isError: false }
  }
  const result = output as { content?: unknown; isError?: boolean }
  if (!Array.isArray(result.content)) {
    return { texts: [], images: [], other: output, isError: false }
  }
  const texts: string[] = []
  const images: string[] = []
  for (const part of result.content as McpPart[]) {
    if (part.type === 'text' && typeof part.text === 'string') {
      texts.push(part.text)
    } else if (part.type === 'image' && typeof part.data === 'string') {
      images.push(`data:${part.mimeType ?? 'image/png'};base64,${part.data}`)
    } else {
      texts.push(JSON.stringify(part))
    }
  }
  return { texts, images, isError: result.isError === true }
}
