import { describe, expect, it } from 'bun:test'
import type { UIMessage } from 'ai'
import { isKeepWarmType } from '@/lib/llm-providers/local-server'
import { slowLoadTipApplies, waitingMessageId } from './slow-load'

const user = (id: string) =>
  ({ id, role: 'user', parts: [{ type: 'text', text: 'hi' }] }) as UIMessage
const reply = (id: string, parts: UIMessage['parts'] = []) =>
  ({ id, role: 'assistant', parts }) as UIMessage
const said = (text: string) => [{ type: 'text' as const, text }]

describe('Sumo: the slow-load tip', () => {
  it('waits on a follow-up message that has no output yet', () => {
    const chat = [user('u1'), reply('a1', said('ok')), user('u2')]
    expect(waitingMessageId(chat, true)).toBe('u2')
    expect(waitingMessageId([...chat, reply('a2')], true)).toBe('u2')
    expect(
      waitingMessageId([...chat, reply('a2', [{ type: 'step-start' }])], true),
    ).toBe('u2')
  })

  it('stops waiting at the first output: text, reasoning or a tool', () => {
    const chat = [user('u1'), reply('a1', said('ok')), user('u2')]
    expect(
      waitingMessageId([...chat, reply('a2', said('Th'))], true),
    ).toBeNull()
    expect(
      waitingMessageId(
        [...chat, reply('a2', [{ type: 'reasoning', text: '' }])],
        true,
      ),
    ).toBeNull()
  })

  it('never shows on a first question or when nothing runs', () => {
    expect(waitingMessageId([user('u1')], true)).toBeNull()
    const chat = [user('u1'), reply('a1', said('ok')), user('u2')]
    expect(waitingMessageId(chat, false)).toBeNull()
  })

  it('applies to models that follow Keep Warm only', () => {
    expect(isKeepWarmType('llama-cpp')).toBe(true)
    expect(isKeepWarmType('strata')).toBe(true)
    expect(isKeepWarmType('sumo-run')).toBe(true)
    expect(isKeepWarmType('ollama')).toBe(false)
    expect(isKeepWarmType('anthropic')).toBe(false)
    expect(isKeepWarmType(undefined)).toBe(false)
  })

  it('shows only when Keep Warm is Per turn', () => {
    expect(slowLoadTipApplies(true, 'turn')).toBe(true)
    expect(slowLoadTipApplies(true, 'session')).toBe(false)
    expect(slowLoadTipApplies(true, 'forever')).toBe(false)
    expect(slowLoadTipApplies(false, 'turn')).toBe(false)
  })
})
