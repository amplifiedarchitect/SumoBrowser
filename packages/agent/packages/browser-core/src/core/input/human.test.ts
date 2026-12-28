import { describe, expect, test } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { setRemoteBatch } from '../batch'
import type { Observer } from '../observer/observer'
import type { PageManager } from '../pages'
import { type HumanPace, humanType, mousePath } from './human'
import { type Hand, Input } from './input'

/** A session that logs each event with the clock the pace keeps. */
function page(options: { failAt?: number } = {}) {
  const log: { at: number; event: string; x?: number; y?: number }[] = []
  let now = 0
  const note = async (event: string, at: { x?: number; y?: number } = {}) => {
    if (log.length === options.failAt) throw new Error('CDP connection lost')
    log.push({ at: now, event, x: at.x, y: at.y })
  }
  const session = {
    Input: {
      dispatchKeyEvent: (e: { type: string; key: string }) =>
        note(`${e.type}:${e.key}`),
      dispatchMouseEvent: (e: { type: string; x: number; y: number }) =>
        note(e.type, e),
      insertText: (e: { text: string }) => note(`insert:${e.text}`),
    },
  } as unknown as ProtocolApi
  const pace: HumanPace = {
    wait: async (ms) => {
      now += ms
      await Promise.resolve()
    },
  }
  const input = (hand: Hand = { pace, mouse: {} }) =>
    new Input(
      {} as Observer,
      { getSession: async () => ({ session }) } as unknown as PageManager,
      1,
      hand,
    )
  return { session, log, pace, input, clock: () => now }
}

const QUESTION = 'Find me the cheapest TV stand for my 55 inch Hisense'

describe('typing at a person’s pace', () => {
  test('one key at a time, each held and followed by its own wait', async () => {
    const { session, log, pace, clock } = page()
    await humanType(session, QUESTION, pace)
    const typed = log.filter((e) => e.event.startsWith('char:'))
    expect(typed.map((e) => e.event.slice(5)).join('')).toBe(QUESTION)
    const gaps = typed.slice(1).map((e, i) => e.at - (typed[i]?.at ?? 0))
    expect(Math.min(...gaps)).toBeGreaterThan(70)
    expect(new Set(gaps.map(Math.round)).size).toBeGreaterThan(20)
    // 52 letters: some 9 seconds, never at once
    expect(clock()).toBeGreaterThan(5_000)
    expect(clock()).toBeLessThan(16_000)
  })

  test('a capital is typed with Shift', async () => {
    const { session, log, pace } = page()
    await humanType(session, 'aB', pace)
    expect(log.map((e) => e.event)).toEqual([
      'keyDown:a',
      'char:a',
      'keyUp:a',
      'keyDown:Shift',
      'keyDown:B',
      'char:B',
      'keyUp:B',
      'keyUp:Shift',
    ])
  })

  test('a line break never presses Enter', async () => {
    const { session, log, pace } = page()
    await humanType(session, 'a\r\nb', pace)
    expect(log.map((e) => e.event)).toContain('insert:\n')
    expect(log.some((e) => e.event.includes('Enter'))).toBe(false)
  })

  test('a very long text fits in the step’s time', async () => {
    const { session, pace, clock } = page()
    await humanType(session, 'word '.repeat(700), pace)
    expect(clock()).toBeLessThan(105_000)
  })

  test('Stop ends it at once, with no key left down', async () => {
    const { session, log } = page()
    const stop = new AbortController()
    const typing = humanType(session, QUESTION, { signal: stop.signal })
    await new Promise((resolve) => setTimeout(resolve, 300))
    stop.abort(new Error('stopped'))
    await expect(typing).rejects.toThrow('stopped')
    const sent = log.length
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(log.length).toBe(sent)
    const count = (type: string) =>
      log.filter((e) => e.event.startsWith(type)).length
    expect(count('keyUp')).toBe(count('keyDown'))
    expect(count('char:')).toBeLessThan(6)
  })

  test('an error says how far it came, and nothing is typed twice', async () => {
    const { log, input } = page({ failAt: 9 })
    await expect(input().type('hello there')).rejects.toThrow(
      /Typing stopped after about \d+ of 11 characters.*Look at the box/,
    )
    expect(log.filter((e) => e.event === 'char:h').length).toBe(1)
  })
})

describe('the mouse at a person’s pace', () => {
  test('it travels to the point, stops, and presses exactly there', async () => {
    const { log, input } = page()
    await input({
      pace: page().pace,
      mouse: { at: { x: 100, y: 100 } },
    }).clickAt(700, 500)
    const moves = log.filter((e) => e.event === 'mouseMoved')
    expect(moves.length).toBeGreaterThan(15)
    for (const event of ['mousePressed', 'mouseReleased']) {
      expect(log.filter((e) => e.event === event)).toMatchObject([
        { x: 700, y: 500 },
      ])
    }
    expect(moves.at(-1)).toMatchObject({ x: 700, y: 500 })
  })

  test('the next move starts where the last one ended', async () => {
    const { log, input, pace } = page()
    const hand = { pace, mouse: {} }
    await input(hand).clickAt(300, 300)
    log.length = 0
    await input(hand).hoverAt(310, 300)
    expect(Math.abs((log[0]?.x ?? 0) - 300)).toBeLessThan(8)
  })

  test('a phone gets a tap, not a moving mouse', async () => {
    const { session, log, input } = page()
    setRemoteBatch(session, async () => undefined)
    await input().clickAt(200, 200)
    expect(log.map((e) => e.event)).toEqual([
      'mouseMoved',
      'mousePressed',
      'mouseReleased',
    ])
  })

  test('typing at a point clicks it, clears it by keys, then types', async () => {
    const { log, input } = page()
    await input().typeAt(50, 60, 'hi', true)
    const events = log.map((e) => e.event)
    const order = ['mouseReleased', 'keyDown:a', 'keyDown:Backspace', 'char:h']
    expect(order.map((e) => events.indexOf(e))).toEqual(
      order.map((e) => events.indexOf(e)).sort((a, b) => a - b),
    )
    expect(events.at(-1)).toBe('keyUp:i')
  })

  test('no two ways are the same', () => {
    const [from, to] = [
      { x: 0, y: 0 },
      { x: 400, y: 300 },
    ]
    expect(mousePath(from, to)).not.toEqual(mousePath(from, to))
  })
})

test('without a hand, input goes as fast as before', async () => {
  const { log, session } = page()
  const input = new Input(
    {} as Observer,
    { getSession: async () => ({ session }) } as unknown as PageManager,
    1,
  )
  await input.clickAt(700, 500)
  await input.type('ab')
  expect(log.map((e) => e.event)).toEqual([
    'mouseMoved',
    'mousePressed',
    'mouseReleased',
    'keyDown:a',
    'char:a',
    'keyUp:a',
    'keyDown:b',
    'char:b',
    'keyUp:b',
  ])
})
