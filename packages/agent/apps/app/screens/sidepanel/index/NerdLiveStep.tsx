import type { UIMessage } from 'ai'
import type { FC } from 'react'
import { getMessageSegments } from './getMessageSegments'
import { useNow } from './NerdToolRow'
import { liveStepText, replyMeta } from './reply-meta'
import { formatToolName } from './ToolBatch'

/**
 * Sumo Nerd mode: beside the typing dots, what the running reply is on now,
 * with a clock that ticks each second ("Step 14 · running act, 2.1 s").
 */
export const NerdLiveStep: FC<{ message: UIMessage }> = ({ message }) => {
  const now = useNow(true)
  const toolNames: Record<string, string> = {}
  for (const segment of getMessageSegments(message, true, true)) {
    if (segment.type !== 'tool-batch') continue
    for (const tool of segment.tools) {
      toolNames[tool.toolCallId] = formatToolName(tool.toolName)
    }
  }
  const text = liveStepText(replyMeta(message), toolNames, now)
  if (!text) return null
  return (
    <span className="self-center text-muted-foreground text-xs tabular-nums">
      {text}
    </span>
  )
}
