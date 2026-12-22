import { defineExtensionMessaging } from '@webext-core/messaging'

export const RuntimeMessageType = {
  selectionChanged: 'runtime.selectionChanged',
  stopAgent: 'runtime.stopAgent',
} as const

export const MAX_SELECTED_TEXT_LENGTH = 5000

/** A page's selected text; empty when the selection is gone. */
export interface RuntimeSelectionData {
  text: string
}

export interface RuntimeStopAgentData {
  conversationId: string
}

type RuntimeMessagesProtocol = {
  [RuntimeMessageType.selectionChanged](data: RuntimeSelectionData): void
  [RuntimeMessageType.stopAgent](data: RuntimeStopAgentData): void
}

const { sendMessage, onMessage } =
  defineExtensionMessaging<RuntimeMessagesProtocol>()

export { onMessage as onRuntimeMessage, sendMessage as sendRuntimeMessage }
