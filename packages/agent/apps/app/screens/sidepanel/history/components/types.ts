export interface HistoryConversation {
  id: string
  lastMessagedAt: number
  /** History's name: a synopsis of the first message. */
  title: string
  lastUserMessage: string
}

export type TimeGroup = 'today' | 'thisWeek' | 'thisMonth' | 'older'

export interface GroupedConversations {
  today: HistoryConversation[]
  thisWeek: HistoryConversation[]
  thisMonth: HistoryConversation[]
  older: HistoryConversation[]
}
