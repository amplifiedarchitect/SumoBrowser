import { describe, expect, test } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { typeText } from './keyboard'

/** A session that logs what it is sent and answers when release() is called. */
function heldSession() {
  const sent: string[] = []
  const waiting: Array<() => void> = []
  const answer = (label: string) => {
    sent.push(label)
    return new Promise<void>((resolve) => waiting.push(resolve))
  }
  const session = {
    Input: {
      dispatchKeyEvent: (e: { type: string; key?: string }) =>
        answer(`${e.type}:${e.key}`),
      insertText: (e: { text: string }) =>
        answer(`insertText:${JSON.stringify(e.text)}`),
    },
  } as unknown as ProtocolApi
  const release = () => {
    for (const resolve of waiting.splice(0)) resolve()
  }
  return { session, sent, release }
}

async function typeAll(text: string): Promise<string[]> {
  const { session, sent, release } = heldSession()
  let done = false
  const typing = typeText(session, text).then(() => {
    done = true
  })
  while (!done) {
    release()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await typing
  return sent
}

describe('typeText and line breaks', () => {
  test('a line break is inserted as text, never pressed as Enter', async () => {
    const sent = await typeAll('hi\nyo')
    expect(sent).toEqual([
      'keyDown:h',
      'char:h',
      'keyUp:h',
      'keyDown:i',
      'char:i',
      'keyUp:i',
      'insertText:"\\n"',
      'keyDown:y',
      'char:y',
      'keyUp:y',
      'keyDown:o',
      'char:o',
      'keyUp:o',
    ])
    expect(sent.some((e) => e.includes('Enter'))).toBe(false)
  })

  test('a Windows line break is one break', async () => {
    const sent = await typeAll('a\r\nb')
    expect(sent.filter((e) => e.startsWith('insertText'))).toEqual([
      'insertText:"\\n"',
    ])
  })

  test('a browser that refuses insertText gets Shift+Enter, never a bare Enter', async () => {
    const sent: Array<{ type: string; key?: string; modifiers?: number }> = []
    const session = {
      Input: {
        dispatchKeyEvent: async (e: {
          type: string
          key?: string
          modifiers?: number
        }) => {
          sent.push(e)
        },
        insertText: async () => {
          throw new Error("'Input.insertText' wasn't found")
        },
      },
    } as unknown as ProtocolApi
    await typeText(session, 'a\nb')
    const enter = sent.filter((e) => e.key === 'Enter')
    expect(enter.length).toBeGreaterThan(0)
    for (const e of enter) expect(e.modifiers).toBe(8)
    expect(sent.map((e) => `${e.type}:${e.key}`)).toContain('keyDown:Shift')
    expect(sent.at(-1)).toMatchObject({ type: 'keyUp', key: 'b' })
  })

  test('the break waits for the keys before it', async () => {
    const { session, sent, release } = heldSession()
    const typing = typeText(session, 'a\nb')
    await Promise.resolve()
    expect(sent).toEqual(['keyDown:a', 'char:a', 'keyUp:a'])
    release()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(sent.at(-1)).toBe('insertText:"\\n"')
    release()
    await new Promise((resolve) => setTimeout(resolve, 0))
    release()
    await typing
    expect(sent.at(-1)).toBe('keyUp:b')
  })
})
