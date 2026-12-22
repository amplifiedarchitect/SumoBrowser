import { describe, expect, it } from 'bun:test'
import type { UIMessage, UIMessageChunk } from 'ai'
import {
  lastTaskMessage,
  RESUME_TURN_PROMPT,
  RESUME_TURN_TEXT,
  TurnCheckpoint,
  UNFINISHED_TURN_NOTE,
} from '../../../src/api/services/turn-checkpoint'

const user: UIMessage = {
  id: 'u1',
  role: 'user',
  parts: [{ type: 'text', text: 'find the cheapest 64GB DDR4' }],
}

function chunks(): UIMessageChunk[] {
  return [
    { type: 'start', messageId: 'a1' },
    { type: 'start-step' },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: 'Looking at Newegg.' },
    { type: 'text-end', id: 't1' },
    {
      type: 'tool-input-available',
      toolCallId: 'c1',
      toolName: 'snapshot',
      input: { page: 1 },
    },
    { type: 'tool-output-available', toolCallId: 'c1', output: 'page text' },
    { type: 'finish-step' },
    { type: 'start-step' },
    {
      type: 'tool-input-available',
      toolCallId: 'c2',
      toolName: 'run',
      input: { code: 'return 1' },
    },
  ]
}

async function drain(stream: ReadableStream<UIMessageChunk>, upTo: number) {
  const reader = stream.getReader()
  for (let i = 0; i < upTo; i++) await reader.read()
  return reader
}

describe('TurnCheckpoint (an unfinished turn stays in history)', () => {
  it('saves the user message with the note when the turn starts', async () => {
    const saves: UIMessage[][] = []
    const checkpoint = new TurnCheckpoint([user], async (m) => {
      saves.push(m)
    })
    await checkpoint.close()
    expect(saves).toHaveLength(1)
    expect(saves[0]?.[0]).toEqual(user)
    expect(saves[0]?.[1]?.role).toBe('assistant')
    expect(saves[0]?.[1]?.parts).toEqual([
      { type: 'text', text: UNFINISHED_TURN_NOTE },
    ])
  })

  it('saves the reply so far at each step end, without a call still waiting', async () => {
    const saves: UIMessage[][] = []
    const checkpoint = new TurnCheckpoint([user], async (m) => {
      saves.push(m)
    })
    const source = new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of chunks()) controller.enqueue(chunk)
      },
    })
    // Every chunk passes through unchanged; the stream is left open, as when
    // the server stops mid-turn.
    const reader = await drain(checkpoint.observe(source), chunks().length)
    await checkpoint.close()
    reader.releaseLock()

    const last = saves.at(-1) ?? []
    expect(last[0]).toEqual(user)
    const reply = last[1]
    expect(reply?.id).toBe('a1')
    expect(reply?.role).toBe('assistant')
    const types = reply?.parts.map((part) => part.type)
    expect(types).toContain('text')
    expect(types).toContain('tool-snapshot')
    expect(types).not.toContain('tool-run')
    expect(reply?.parts.at(-1)).toEqual({
      type: 'text',
      text: UNFINISHED_TURN_NOTE,
    })
  })

  it('saves nothing after close, so the finished turn lands last', async () => {
    const saves: UIMessage[][] = []
    const checkpoint = new TurnCheckpoint([user], async (m) => {
      saves.push(m)
    })
    await checkpoint.close()
    const count = saves.length
    const source = new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of chunks()) controller.enqueue(chunk)
        controller.close()
      },
    })
    const reader = checkpoint.observe(source).getReader()
    while (!(await reader.read()).done) {}
    await checkpoint.close()
    expect(saves).toHaveLength(count)
  })

  it('keeps going when a save fails', async () => {
    let calls = 0
    const checkpoint = new TurnCheckpoint([user], async () => {
      calls += 1
      throw new Error('disk full')
    })
    await checkpoint.close()
    expect(calls).toBe(1)
  })
})

describe('lastTaskMessage', () => {
  const user = (text: string): UIMessage => ({
    id: crypto.randomUUID(),
    role: 'user',
    parts: [{ type: 'text', text }],
  })
  const reply: UIMessage = {
    id: 'r',
    role: 'assistant',
    parts: [{ type: 'text', text: 'working' }],
  }

  it('finds the task words behind resumes, in the form the model was sent', () => {
    const messages = [
      user(
        'page: https://a.test\n<USER_QUERY>\npost my video on X\n</USER_QUERY>',
      ),
      reply,
      user(RESUME_TURN_PROMPT),
      reply,
      user(RESUME_TURN_TEXT),
    ]
    expect(lastTaskMessage(messages)).toBe('post my video on X')
  })

  it('is empty when there is no user message', () => {
    expect(lastTaskMessage([reply])).toBe('')
  })
})
