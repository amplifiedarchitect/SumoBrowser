import { useEffect, useState } from 'react'
import { isWorkableTab } from '@/components/elements/available-tabs.hooks'
import { createSumoAction } from '@/lib/chat-actions/types'
import { track } from '@/lib/metrics/track'
import { useChatSessionContext } from '@/modules/chat/chat-session-context'
import type { ChatMode } from '@/modules/chat/chat-types'
import {
  useLinkedTabsSync,
  useRunTabs,
  useTabsLeavingGroups,
} from '@/modules/chat/run-tabs.hooks'

export interface ChatActionsConfig {
  /** Analytics event names scoped to the origin */
  events: {
    modeChanged: string
    stopClicked: string
    suggestionClicked: string
    tabToggled: string
    tabRemoved: string
    aiTriggered: string
  }
  /** Auto-attach current active tab on mount (sidepanel only) */
  autoAttachActiveTab?: boolean
}

export function useChatActions(config: ChatActionsConfig) {
  const session = useChatSessionContext()
  const { mode, setMode, sendMessage, stop, messages, status } = session

  const [input, setInput] = useState('')
  const [attachedTabs, setAttachedTabs] = useState<chrome.tabs.Tab[]>([])
  const [ownTabAttached, setOwnTabAttached] = useState(
    !config.autoAttachActiveTab,
  )
  const [mounted, setMounted] = useState(false)
  useRunTabs(session.conversationId, status, setAttachedTabs)
  useLinkedTabsSync(
    session.conversationId,
    ownTabAttached ? attachedTabs : undefined,
  )
  useTabsLeavingGroups(session.conversationId, attachedTabs, setAttachedTabs)

  useEffect(() => {
    setMounted(true)
  }, [])

  // Auto-attach current tab on mount (sidepanel)
  useEffect(() => {
    if (!config.autoAttachActiveTab) return
    ;(async () => {
      const currentTab = (
        await chrome.tabs.query({ active: true, currentWindow: true })
      ).filter(isWorkableTab)
      setAttachedTabs(currentTab)
      setOwnTabAttached(true)
    })()
  }, [config.autoAttachActiveTab])

  const handleModeChange = (newMode: ChatMode) => {
    track(config.events.modeChanged, { from: mode, to: newMode })
    setMode(newMode)
  }

  const handleStop = () => {
    track(config.events.stopClicked)
    stop()
  }

  const toggleTabSelection = (tab: chrome.tabs.Tab) => {
    setAttachedTabs((prev) => {
      const isSelected = prev.some((t) => t.id === tab.id)
      track(config.events.tabToggled, {
        action: isSelected ? 'removed' : 'added',
      })
      if (isSelected) {
        return prev.filter((t) => t.id !== tab.id)
      }
      return [...prev, tab]
    })
  }

  const removeTab = (tabId?: number) => {
    track(config.events.tabRemoved)
    setAttachedTabs((prev) => prev.filter((t) => t.id !== tabId))
  }

  const executeMessage = (customMessageText?: string) => {
    const messageText = customMessageText ? customMessageText : input.trim()
    if (!messageText) return

    const sent = attachedTabs.length
      ? sendMessage({
          text: messageText,
          action: createSumoAction({
            mode,
            message: messageText,
            tabs: attachedTabs,
          }),
        })
      : sendMessage({ text: messageText })

    // Keep the draft when the send did not happen, so a refusal does not cost
    // the user what they typed.
    if (!sent) return
    setInput('')
    // The tabs stay attached: the run's tabs are kept (useRunTabs).
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (messages.length === 0) {
      track(config.events.aiTriggered, {
        mode,
        tabs_count: attachedTabs.length,
      })
    }
    executeMessage()
  }

  const handleSuggestionClick = (suggestion: string) => {
    track(config.events.suggestionClicked, { mode })
    executeMessage(suggestion)
  }

  const { stop: _stop, ...restSession } = session

  return {
    ...restSession,
    input,
    setInput,
    attachedTabs,
    setAttachedTabs,
    mounted,
    handleModeChange,
    handleStop,
    toggleTabSelection,
    removeTab,
    executeMessage,
    handleSubmit,
    handleSuggestionClick,
  }
}
