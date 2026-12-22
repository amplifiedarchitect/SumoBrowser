import type { UIMessage } from 'ai'

export type ToolInvocationState =
  | 'partial-call'
  | 'call'
  | 'result'
  | 'input-streaming'
  | 'input-available'
  | 'output-available'
  | 'output-error'
  | 'approval-requested'
  | 'approval-responded'
  | 'output-denied'

export interface ToolInvocationInfo {
  state: ToolInvocationState
  toolCallId: string
  toolName: string
  input: Record<string, unknown>
  output: unknown
  /** Why the call failed (state output-error). */
  errorText?: string
  approval?: { id: string; approved?: boolean; reason?: string }
}

export type NudgeType = 'schedule_suggestion' | 'app_connection'

export interface NudgeData {
  type: NudgeType
  [key: string]: unknown
}

export type MessageSegment =
  | { type: 'text'; key: string; text: string }
  | { type: 'reasoning'; key: string; text: string; isStreaming: boolean }
  | { type: 'tool-batch'; key: string; tools: ToolInvocationInfo[] }
  | { type: 'nudge'; key: string; nudgeType: NudgeType; data: NudgeData }
  // Sumo: a message the user sent while the turn ran.
  | {
      type: 'steer'
      key: string
      text: string
      intent: 'add' | 'pivot'
      status: 'queued' | 'delivered'
      step?: number
    }
  // Sumo: the run has been silent a long time (never dropped for it).
  | {
      type: 'stuck'
      key: string
      step: number
      tool?: string
      silentMs: number
    }

const NUDGE_TOOLS = new Set(['suggest_schedule', 'suggest_app_connection'])

function parseNudgeOutput(output: unknown): NudgeData | null {
  try {
    const result = output as {
      content?: Array<{ type: string; text?: string }>
      isError?: boolean
    }
    if (result?.isError) return null

    const text = result?.content?.find((c) => c.type === 'text')?.text
    if (!text) return null

    const parsed = JSON.parse(text)
    if (
      parsed?.type === 'schedule_suggestion' ||
      parsed?.type === 'app_connection'
    ) {
      return parsed as NudgeData
    }
  } catch {
    return null
  }
  return null
}

const RUN_NOTE_TYPES = new Set(['data-steer', 'data-run-stuck'])

/**
 * Sumo: the segment of a run note part. A stuck notice
 * shows only on the live last message, and not once the run moved again.
 */
function runNoteSegment(
  messageId: string,
  part: UIMessage['parts'][number],
  index: number,
  live: boolean,
): MessageSegment | null {
  const data = (part as { data?: Record<string, unknown> }).data ?? {}
  const id = (part as { id?: string }).id ?? String(index)
  if (part.type === 'data-steer') {
    if (typeof data.text !== 'string') return null
    return {
      type: 'steer',
      key: `${messageId}-${id}`,
      text: data.text,
      intent: data.intent === 'pivot' ? 'pivot' : 'add',
      status: data.status === 'delivered' ? 'delivered' : 'queued',
      ...(typeof data.step === 'number' ? { step: data.step } : {}),
    }
  }
  if (data.cleared === true || !live) return null
  return {
    type: 'stuck',
    key: `${messageId}-${id}`,
    step: typeof data.step === 'number' ? data.step : 0,
    ...(typeof data.tool === 'string' ? { tool: data.tool } : {}),
    silentMs: typeof data.silentMs === 'number' ? data.silentMs : 0,
  }
}

/** Adds a run note's segment, closing the tool batch before it. */
function pushRunNote(
  segments: MessageSegment[],
  flushToolBatch: () => void,
  messageId: string,
  part: UIMessage['parts'][number],
  index: number,
  state: { isStreaming: boolean; isLastMessage: boolean },
): void {
  const note = runNoteSegment(
    messageId,
    part,
    index,
    state.isStreaming && state.isLastMessage,
  )
  if (!note) return
  flushToolBatch()
  segments.push(note)
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one ordered pass over a message's parts; each kind's branch is a line or a helper
export function getMessageSegments(
  message: UIMessage,
  isLastMessage: boolean,
  isStreaming: boolean,
): MessageSegment[] {
  const segments: MessageSegment[] = []
  let currentToolBatch: ToolInvocationInfo[] = []
  let textSegmentCount = 0
  let reasoningSegmentCount = 0

  const flushToolBatch = () => {
    if (currentToolBatch.length > 0) {
      segments.push({
        type: 'tool-batch',
        key: `${message.id}-tools-${currentToolBatch[0].toolCallId}`,
        tools: [...currentToolBatch],
      })
      currentToolBatch = []
    }
  }

  for (let i = 0; i < message.parts.length; i++) {
    const part = message.parts[i]

    if (RUN_NOTE_TYPES.has(part.type)) {
      pushRunNote(segments, flushToolBatch, message.id, part, i, {
        isStreaming,
        isLastMessage,
      })
    } else if (part.type === 'text') {
      flushToolBatch()
      segments.push({
        type: 'text',
        key: `${message.id}-text-${textSegmentCount}`,
        text: part.text,
      })
      textSegmentCount++
    } else if (part.type === 'reasoning') {
      flushToolBatch()
      segments.push({
        type: 'reasoning',
        key: `${message.id}-reasoning-${reasoningSegmentCount}`,
        text: part.text,
        isStreaming:
          isStreaming && i === message.parts.length - 1 && isLastMessage,
      })
      reasoningSegmentCount++
    } else if (part.type?.startsWith('tool-') || part.type === 'dynamic-tool') {
      const toolPart = part as {
        toolCallId: string
        type: string
        toolName?: string
        state: ToolInvocationState
        input: Record<string, unknown>
        output: unknown
        errorText?: string
        approval?: { id: string; approved?: boolean; reason?: string }
      }
      const toolName =
        part.type === 'dynamic-tool'
          ? (toolPart.toolName ?? 'tool')
          : toolPart.type.replace('tool-', '')

      if (NUDGE_TOOLS.has(toolName) && toolPart.state === 'output-available') {
        flushToolBatch()
        const nudgeData = parseNudgeOutput(toolPart.output)
        if (nudgeData) {
          segments.push({
            type: 'nudge',
            key: `${message.id}-nudge-${toolPart.toolCallId}`,
            nudgeType: nudgeData.type,
            data: nudgeData,
          })
        }
      } else if (!NUDGE_TOOLS.has(toolName)) {
        currentToolBatch.push({
          state: toolPart.state,
          toolCallId: toolPart.toolCallId,
          toolName,
          input: toolPart?.input ?? {},
          output: toolPart?.output,
          ...(toolPart?.errorText ? { errorText: toolPart.errorText } : {}),
          approval: toolPart?.approval,
        })
      }
    }
  }

  flushToolBatch()

  return segments
}
