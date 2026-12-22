import type { FC } from 'react'
import { useRunningConversations } from '@/lib/sumo/running-conversations'
import { ConversationItem } from './ConversationItem'
import type { HistoryConversation } from './types'

export interface ConversationGroupProps {
  label: string
  conversations: HistoryConversation[]
  onDelete?: (id: string) => void
  activeConversationId: string
}

export const ConversationGroup: FC<ConversationGroupProps> = ({
  label,
  conversations,
  onDelete,
  activeConversationId,
}) => {
  // Sumo: a blue dot on each running thread.
  const { runningIds, tabsFor } = useRunningConversations()
  if (conversations.length === 0) return null

  return (
    <div className="mb-4">
      <h3 className="mb-2 px-3 font-semibold text-muted-foreground text-xs uppercase tracking-wider">
        {label}
      </h3>
      <div className="space-y-1">
        {conversations.map((conversation) => (
          <ConversationItem
            key={conversation.id}
            conversation={conversation}
            onDelete={onDelete}
            isActive={conversation.id === activeConversationId}
            isRunning={runningIds.has(conversation.id)}
            tabIds={tabsFor(conversation.id)}
          />
        ))}
      </div>
    </div>
  )
}
