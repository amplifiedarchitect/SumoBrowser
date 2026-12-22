import {
  BotIcon,
  CheckCircle2,
  CircleDashed,
  Clock,
  Loader2,
  ShieldX,
  XCircle,
} from 'lucide-react'
import { type FC, useEffect, useState } from 'react'
import {
  Task,
  TaskContent,
  TaskItem,
  TaskTrigger,
} from '@/components/ai-elements/task'
import type {
  ToolInvocationInfo,
  ToolInvocationState,
} from './getMessageSegments'
import { NerdToolRow } from './NerdToolRow'
import { durationText, type ReplyMeta } from './reply-meta'

export interface ToolBatchProps {
  tools: ToolInvocationInfo[]
  isLastBatch: boolean
  isLastMessage: boolean
  isStreaming: boolean
  /** Sumo Nerd mode: every call whole, with its times and tokens. */
  nerd?: boolean
  /** The reply's metadata (Nerd mode timings). */
  meta?: ReplyMeta
}

export const ToolBatch: FC<ToolBatchProps> = ({
  tools,
  isLastBatch,
  isLastMessage,
  isStreaming,
  nerd = false,
  meta,
}) => {
  const shouldBeOpen = nerd || (isLastMessage && isLastBatch && isStreaming)
  const [isOpen, setIsOpen] = useState(shouldBeOpen)
  const [hasUserInteracted, setHasUserInteracted] = useState(false)

  useEffect(() => {
    // Sumo: Nerd mode keeps every batch open until the user closes it.
    if (nerd) return
    if (isLastMessage && !hasUserInteracted) {
      if (isLastBatch) {
        setIsOpen(isStreaming)
      } else {
        setIsOpen(false)
      }
    }
  }, [isStreaming, isLastMessage, isLastBatch, hasUserInteracted, nerd])

  const completedCount = tools.filter((t) => isToolCompleted(t.state)).length
  const toolMs = tools.reduce(
    (sum, t) => sum + (meta?.tools?.[t.toolCallId]?.ms ?? 0),
    0,
  )
  const triggerTitle = `${completedCount}/${tools.length} actions completed${
    nerd && toolMs > 0 ? ` · ${durationText(toolMs)} in tools` : ''
  }`

  const onManualToggle = (newState: boolean) => {
    setHasUserInteracted(true)
    setIsOpen(newState)
  }

  return (
    <Task open={isOpen} onOpenChange={onManualToggle}>
      <TaskTrigger title={triggerTitle} TriggerIcon={BotIcon} />
      <TaskContent>
        {nerd &&
          tools.map((tool) => {
            const toolMeta = meta?.tools?.[tool.toolCallId]
            return (
              <NerdToolRow
                key={tool.toolCallId}
                tool={tool}
                name={formatToolName(tool.toolName)}
                statusIcon={<ToolStatusIcon state={tool.state} />}
                meta={toolMeta}
                step={
                  toolMeta?.step === undefined
                    ? undefined
                    : meta?.steps?.[toolMeta.step]
                }
                running={
                  isToolInProgress(tool.state) && isStreaming && isLastMessage
                }
              />
            )
          })}
        {!nerd &&
          tools.map((tool) => (
            <div key={tool.toolCallId}>
              <TaskItem className="flex items-center gap-2">
                <ToolStatusIcon state={tool.state} />
                <span className="flex-1">{formatToolName(tool.toolName)}</span>
              </TaskItem>
            </div>
          ))}
      </TaskContent>
    </Task>
  )
}

export const formatToolName = (name: string) => {
  return name
    ?.replace(/_/g, ' ')
    ?.replace(/([a-z])([A-Z])/g, '$1 $2')
    ?.replace(/^./, (s) => s.toUpperCase())
}

const isToolCompleted = (state: ToolInvocationState) =>
  state === 'result' || state === 'output-available'

const isToolInProgress = (state: ToolInvocationState) =>
  state === 'call' || state === 'input-available'

const isToolError = (state: ToolInvocationState) => state === 'output-error'

const isToolDenied = (state: ToolInvocationState) => state === 'output-denied'

const isToolWaitingForApproval = (state: ToolInvocationState) =>
  state === 'approval-requested'

const ToolStatusIcon: FC<{ state: ToolInvocationState }> = ({ state }) => {
  if (isToolCompleted(state)) {
    return <CheckCircle2 className="h-3.5 w-3.5 text-green-500" />
  }
  if (isToolWaitingForApproval(state)) {
    return <Clock className="h-3.5 w-3.5 text-yellow-500" />
  }
  if (isToolDenied(state)) {
    return <ShieldX className="h-3.5 w-3.5 text-red-400" />
  }
  if (isToolInProgress(state)) {
    return (
      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-blue)]" />
    )
  }
  if (isToolError(state)) {
    return <XCircle className="h-3.5 w-3.5 text-destructive" />
  }
  return <CircleDashed className="h-3.5 w-3.5 text-muted-foreground" />
}
