import type { ConversationPanelAssignment } from '@sumo/shared/schemas/conversation-panels'
import { storage } from '@wxt-dev/storage'

export type ConversationPanelViews = Record<
  string,
  ConversationPanelAssignment & {
    autoOpenAttempted?: string
    /** The server process the assignment came from. */
    serverInstanceId?: string
  }
>

/**
 * Background-owned tab routing table consumed by thin side-panel views.
 * Session storage survives worker suspension but resets with the browser,
 * matching the lifetime of Chrome tab ids.
 */
export const conversationPanelViewsStorage =
  storage.defineItem<ConversationPanelViews>(
    'session:sumo.side_panel.conversation_views',
    { fallback: {} },
  )

export function conversationForTab(
  views: ConversationPanelViews,
  tabId: number | undefined,
): ConversationPanelAssignment | undefined {
  return tabId === undefined ? undefined : views[String(tabId)]
}

/**
 * Sumo: every running turn the server reports, panel tab or
 * not. History lights its button and marks each running thread from it.
 */
export const runningConversationsStorage = storage.defineItem<
  Array<{ conversationId: string; runId: string }>
>('session:sumo.running_conversations', { fallback: [] })
