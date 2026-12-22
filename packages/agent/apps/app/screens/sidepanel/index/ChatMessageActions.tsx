import { CopyIcon } from 'lucide-react'
import type { FC } from 'react'
import { MessageAction, MessageActions } from '@/components/ai-elements/message'
import { SIDEPANEL_MESSAGE_COPIED_EVENT } from '@/lib/constants/analyticsEvents'
import { track } from '@/lib/metrics/track'

export interface ChatMessageActionsProps {
  messageText: string
  /** Sumo: "Context 41,230 / 262,144 tokens (16%)", right of Copy; null = none. */
  contextText: string | null
  /** Sumo: "Round 2 of 5" when the task went past its first round. */
  roundText: string | null
  /** Sumo Nerd mode: "3m 12s · 61 steps · 112,322 in / 1,978 out tokens". */
  runText?: string | null
}

/**
 * Sumo: under each finished reply, Copy and the live context line. The
 * thumbs up/down are gone (they only ever reported to an analytics service).
 * The row sits half as far from the reply and from the next message as the
 * conversation's other gaps (-my-4 against its gap-8: 16px each).
 */
export const ChatMessageActions: FC<ChatMessageActionsProps> = ({
  messageText,
  contextText,
  roundText,
  runText = null,
}) => {
  const details = [roundText, runText, contextText].filter(Boolean).join(' · ')
  return (
    <MessageActions className="-my-4">
      <MessageAction
        onClick={() => {
          navigator.clipboard.writeText(messageText)
          track(SIDEPANEL_MESSAGE_COPIED_EVENT)
        }}
        label="Copy"
        tooltip="Copy to clipboard"
      >
        <CopyIcon className="size-3" />
      </MessageAction>
      {details && (
        <span className="text-muted-foreground text-xs tabular-nums">
          {details}
        </span>
      )}
    </MessageActions>
  )
}
