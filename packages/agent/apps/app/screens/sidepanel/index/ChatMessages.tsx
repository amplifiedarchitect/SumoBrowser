import type { UIMessage } from 'ai'
import { Bot } from 'lucide-react'
import { type FC, memo, useState } from 'react'
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { Message, MessageContent } from '@/components/ai-elements/message'
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from '@/components/ai-elements/reasoning'
import { FileLinkMessageResponse } from '@/components/chat/FileLinkMessageResponse'
import { useAdvancedSettings } from '@/lib/advanced-settings/advancedSettingsStorage'
import type { ChatAction } from '@/lib/chat-actions/types'
import { keepWarmSettingsPath } from '../../advanced-settings/KeepWarmField'
import { ChatMessageActions } from './ChatMessageActions'
import { ConnectAppCard } from './ConnectAppCard'
import { ConsentRequests } from './ConsentRequests'
import { getMessageSegments } from './getMessageSegments'
import { JtbdPopup } from './JtbdPopup'
import { NerdLiveStep } from './NerdLiveStep'
import { SteerNoteRow, StuckNotice } from './RunNotes'
import { liveContextText, replyMeta, roundText, runText } from './reply-meta'
import { ScheduleSuggestionCard } from './ScheduleSuggestionCard'
import { slowLoadTipApplies, useSlowLoadTip } from './slow-load'
import { ToolBatch } from './ToolBatch'
import { UserActionMessage } from './UserActionMessage'

export interface ChatMessagesProps {
  messages: UIMessage[]
  status: 'streaming' | 'submitted' | 'ready' | 'error'
  getActionForMessage?: (message: UIMessage) => ChatAction | undefined
  /** Sumo: the chosen model's context window, for the live context line. */
  contextWindow?: number
  /** Sumo: the chosen model follows Keep Warm (llama.cpp, Strata): the slow-load tip. */
  keepWarmModel?: boolean
  /** Sumo: steps of this chat's run that wait for the user's approval. */
  conversationId?: string
  showJtbdPopup: boolean
  showDontShowAgain: boolean
  onTakeSurvey: (opts?: { dontShowAgain?: boolean }) => void
  onDismissJtbdPopup: (dontShowAgain: boolean) => void
}

interface ChatMessageRowProps {
  message: UIMessage
  isLastMessage: boolean
  /** The run is streaming into this message: only ever the last one. */
  isStreaming: boolean
  action?: ChatAction
  nerdMode: boolean
  showLiveContext: boolean
  contextWindow?: number
}

/**
 * Sumo: one message of the chat. Memoized, so a streamed token re-renders only
 * the message it lands in; every earlier message keeps its object (the AI SDK
 * replaces only the last one) and skips the render. Without it a long run
 * re-rendered the whole chat per token and the panel stopped drawing.
 */
const ChatMessageRow = memo(function ChatMessageRow({
  message,
  isLastMessage,
  isStreaming,
  action,
  nerdMode,
  showLiveContext,
  contextWindow,
}: ChatMessageRowProps) {
  const segments = getMessageSegments(message, isLastMessage, isStreaming)
  const toolBatches = segments.filter((s) => s.type === 'tool-batch')
  const lastToolBatchKey = toolBatches[toolBatches.length - 1]?.key

  const messageText = segments
    ?.filter((each) => each.type === 'text')
    ?.map((each) => each.text)
    ?.join('\n\n')

  const meta = replyMeta(message)

  return (
    <>
      <Message from={message.role}>
        <MessageContent>
          {action ? (
            <UserActionMessage action={action} />
          ) : (
            segments.map((segment) => {
              switch (segment.type) {
                case 'text':
                  return (
                    <FileLinkMessageResponse key={segment.key}>
                      {segment.text}
                    </FileLinkMessageResponse>
                  )
                case 'reasoning':
                  return (
                    <Reasoning
                      key={segment.key}
                      className="w-full"
                      isStreaming={segment.isStreaming}
                    >
                      <ReasoningTrigger />
                      <ReasoningContent>{segment.text}</ReasoningContent>
                    </Reasoning>
                  )
                case 'tool-batch':
                  return (
                    <ToolBatch
                      key={segment.key}
                      tools={segment.tools}
                      isLastBatch={segment.key === lastToolBatchKey}
                      isLastMessage={isLastMessage}
                      isStreaming={isStreaming}
                      nerd={nerdMode}
                      meta={meta}
                    />
                  )
                case 'nudge':
                  return segment.nudgeType === 'schedule_suggestion' ? (
                    <ScheduleSuggestionCard
                      key={segment.key}
                      data={segment.data}
                      isLastMessage={isLastMessage}
                    />
                  ) : (
                    <ConnectAppCard
                      key={segment.key}
                      data={segment.data}
                      isLastMessage={isLastMessage}
                    />
                  )
                case 'steer':
                  return (
                    <SteerNoteRow
                      key={segment.key}
                      text={segment.text}
                      intent={segment.intent}
                      status={segment.status}
                      step={segment.step}
                    />
                  )
                case 'stuck':
                  return (
                    <StuckNotice
                      key={segment.key}
                      step={segment.step}
                      tool={segment.tool}
                      silentMs={segment.silentMs}
                    />
                  )
                default:
                  return null
              }
            })
          )}
        </MessageContent>
      </Message>
      {message.role === 'assistant' && (!isLastMessage || !isStreaming) ? (
        <ChatMessageActions
          messageText={messageText}
          contextText={
            showLiveContext
              ? liveContextText(meta.contextTokens, contextWindow)
              : null
          }
          roundText={roundText(meta)}
          runText={nerdMode ? runText(meta) : null}
        />
      ) : null}
    </>
  )
})

export const ChatMessages: FC<ChatMessagesProps> = ({
  messages,
  status,
  getActionForMessage,
  contextWindow,
  keepWarmModel = false,
  conversationId,
  showJtbdPopup,
  showDontShowAgain,
  onTakeSurvey,
  onDismissJtbdPopup,
}) => {
  const isStreaming = status === 'streaming' || status === 'submitted'
  // Sumo: "Show live context" (Settings > Advanced > Chat), on by default.
  const { settings, update } = useAdvancedSettings()
  const lastMessage = messages[messages.length - 1]
  const runningRound =
    lastMessage?.role === 'assistant' ? roundText(replyMeta(lastMessage)) : null
  const slowLoad = useSlowLoadTip(
    messages,
    isStreaming,
    slowLoadTipApplies(keepWarmModel, settings.llamaKeepAlive) &&
      !settings.hideSlowLoadTip,
  )
  // Dismiss hides the tip for the message it showed on; the next wait may show it again.
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)
  const lastUserId = messages.findLast((m) => m.role === 'user')?.id ?? null

  return (
    <>
      <Conversation className="ph-mask">
        <ConversationContent>
          {messages.map((message, messageIndex) => {
            const isLastMessage = messageIndex === messages.length - 1
            return (
              <ChatMessageRow
                key={message.id}
                message={message}
                isLastMessage={isLastMessage}
                isStreaming={isLastMessage && isStreaming}
                action={getActionForMessage?.(message)}
                nerdMode={settings.nerdMode}
                showLiveContext={settings.showLiveContext}
                contextWindow={contextWindow}
              />
            )
          })}
          {showJtbdPopup && (
            <JtbdPopup
              onTakeSurvey={onTakeSurvey}
              onDismiss={onDismissJtbdPopup}
              showDontShowAgain={showDontShowAgain}
            />
          )}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>

      {isStreaming && (
        <div className="flex animate-fadeInUp gap-2 px-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-blue)] text-white">
            <Bot className="h-3.5 w-3.5" />
          </div>
          <div className="flex items-center gap-1 rounded-xl rounded-tl-none border border-border/50 bg-card px-3 py-2.5 shadow-sm">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--accent-blue)] [animation-delay:-0.3s]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--accent-blue)] [animation-delay:-0.15s]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--accent-blue)]" />
          </div>
          {runningRound && (
            <span className="self-center text-muted-foreground text-xs">
              {runningRound}
            </span>
          )}
          {settings.nerdMode && lastMessage?.role === 'assistant' && (
            <NerdLiveStep message={lastMessage} />
          )}
        </div>
      )}
      {isStreaming && slowLoad && dismissedFor !== lastUserId && (
        <div className="mx-3 mt-2 rounded-lg border border-border/50 bg-card px-3 py-2 text-muted-foreground text-xs">
          Model loading slowly? Keep warm is set to Per turn, so the model
          unloads after each reply. Choose Session to skip this wait.{' '}
          <button
            type="button"
            className="font-medium text-[var(--accent-blue)] hover:underline"
            onClick={() =>
              chrome.tabs.create({
                url: chrome.runtime.getURL(keepWarmSettingsPath()),
              })
            }
          >
            Open Keep warm
          </button>
          <div className="mt-1.5 flex gap-3">
            <button
              type="button"
              className="font-medium hover:underline"
              onClick={() => setDismissedFor(lastUserId)}
            >
              Dismiss
            </button>
            <button
              type="button"
              className="font-medium hover:underline"
              onClick={() => update({ hideSlowLoadTip: true })}
            >
              Don't show again
            </button>
          </div>
        </div>
      )}
      {conversationId && (
        <ConsentRequests conversationId={conversationId} active={isStreaming} />
      )}
      <div />
    </>
  )
}
