/**
 * Sumo: a streamed token re-renders only the message it lands in.
 * A long run in the 160 test re-rendered the whole chat per token; the panel's
 * main thread could not keep up and the panel drew black.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test'
import type { UIMessage } from 'ai'
import { parseHTML } from 'linkedom'
import { createElement, type FC, type ReactNode } from 'react'

const { window } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>',
)
Object.assign(globalThis, {
  window,
  document: window.document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  Node: window.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
})

/** Renders of each message's text and tool rows, by the text they show. */
const renders = new Map<string, number>()
const count = (key: string) => renders.set(key, (renders.get(key) ?? 0) + 1)
const wrap: FC<{ children?: ReactNode }> = ({ children }) =>
  createElement('div', null, children)

mock.module('@/components/ai-elements/conversation', () => ({
  Conversation: wrap,
  ConversationContent: wrap,
  ConversationScrollButton: () => null,
}))
mock.module('@/components/ai-elements/message', () => ({
  Message: wrap,
  MessageContent: wrap,
}))
mock.module('@/components/ai-elements/reasoning', () => ({
  Reasoning: wrap,
  ReasoningTrigger: () => null,
  ReasoningContent: ({ children }: { children: string }) => {
    count(`reasoning:${children.slice(0, 6)}`)
    return createElement('p', null, children)
  },
}))
mock.module('@/components/chat/FileLinkMessageResponse', () => ({
  FileLinkMessageResponse: ({ children }: { children: string }) => {
    count(`text:${children.slice(0, 6)}`)
    return createElement('p', null, children)
  },
}))
mock.module('@/lib/advanced-settings/advancedSettingsStorage', () => ({
  useAdvancedSettings: () => ({
    settings: { nerdMode: false, showLiveContext: true },
    update: () => {},
  }),
}))
mock.module('../../advanced-settings/KeepWarmField', () => ({
  keepWarmSettingsPath: () => '',
}))
mock.module('./slow-load', () => ({
  useSlowLoadTip: () => false,
  slowLoadTipApplies: () => false,
}))
mock.module('./ToolBatch', () => ({
  ToolBatch: ({ tools }: { tools: { toolCallId: string }[] }) => {
    count(`tools:${tools[0]?.toolCallId}`)
    return null
  },
}))
const none = () => null
mock.module('./ChatMessageActions', () => ({ ChatMessageActions: none }))
mock.module('./ConnectAppCard', () => ({ ConnectAppCard: none }))
mock.module('./ConsentRequests', () => ({ ConsentRequests: none }))
mock.module('./JtbdPopup', () => ({ JtbdPopup: none }))
mock.module('./NerdLiveStep', () => ({ NerdLiveStep: none }))
mock.module('./ScheduleSuggestionCard', () => ({
  ScheduleSuggestionCard: none,
}))
mock.module('./UserActionMessage', () => ({ UserActionMessage: none }))

let ChatMessages: typeof import('./ChatMessages').ChatMessages
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot

beforeAll(async () => {
  ;({ ChatMessages } = await import('./ChatMessages'))
  ;({ act } = await import('react'))
  ;({ createRoot } = await import('react-dom/client'))
})

/** msg-00 … msg-19: users ask, the assistant thinks, runs a tool and answers. */
function chat(): UIMessage[] {
  return Array.from({ length: 20 }, (_, i) => {
    const id = `msg-${String(i).padStart(2, '0')}`
    if (i % 2 === 0)
      return { id, role: 'user', parts: [{ type: 'text', text: `${id} ask` }] }
    return {
      id,
      role: 'assistant',
      parts: [
        { type: 'reasoning', text: `${id} think`, state: 'done' },
        {
          type: 'tool-click',
          toolCallId: `call-${id}`,
          state: 'output-available',
          input: {},
          output: 'ok',
        },
        { type: 'text', text: `${id} answer`, state: 'done' },
      ],
    } as UIMessage
  })
}

/** What the AI SDK's replaceMessage does per chunk: a new last message, the rest kept. */
function withToken(messages: UIMessage[], token: string): UIMessage[] {
  const last = messages[messages.length - 1]
  const parts = last.parts.map((part, i) =>
    i === last.parts.length - 1 && part.type === 'text'
      ? { ...part, text: part.text + token, state: 'streaming' as const }
      : { ...part },
  )
  return [...messages.slice(0, -1), { ...last, parts }]
}

const props = {
  getActionForMessage: () => undefined,
  showJtbdPopup: false,
  showDontShowAgain: false,
  onTakeSurvey: () => {},
  onDismissJtbdPopup: () => {},
}

describe('ChatMessages while a run streams', () => {
  it('re-renders only the message the token lands in', async () => {
    const root = createRoot(document.getElementById('root') as never)
    let messages = chat()
    await act(async () =>
      root.render(
        createElement(ChatMessages, {
          ...props,
          messages,
          status: 'streaming',
        }),
      ),
    )
    for (const [key, n] of renders) expect([key, n]).toEqual([key, 1])

    const tokens = 50
    for (let i = 0; i < tokens; i++) {
      messages = withToken(messages, ` t${i}`)
      await act(async () =>
        root.render(
          createElement(ChatMessages, {
            ...props,
            messages,
            status: 'streaming',
          }),
        ),
      )
    }

    // Every earlier message: drawn once, never again.
    for (let i = 0; i < 19; i++) {
      const id = `msg-${String(i).padStart(2, '0')}`
      const keys = [...renders.keys()].filter((key) => key.includes(id))
      expect(keys.length).toBeGreaterThan(0)
      for (const key of keys) expect([key, renders.get(key)]).toEqual([key, 1])
    }
    // The streaming message: once per token.
    expect(renders.get('text:msg-19')).toBe(tokens + 1)
    expect(document.body.textContent).toContain('t49')
    await act(async () => root.unmount())
  })
})
