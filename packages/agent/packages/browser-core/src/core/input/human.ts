/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Input at a person's pace, for Social media mode: one key at a time, a mouse
 * that travels to what it clicks, presses that last. keyboard.ts and mouse.ts
 * send the same events as fast as the browser takes them.
 */

import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { getKeyInfo, pressCombo, SELECT_ALL } from './keyboard'
import type { MouseButton } from './mouse'

export interface Point {
  x: number
  y: number
}

/** What makes the pace; a test passes its own clock and dice. */
export interface HumanPace {
  /** Stop: ends the typing at the key it is on. */
  signal?: AbortSignal
  random?: () => number
  wait?: (ms: number) => Promise<void>
}

/** A long text is typed faster, never slower than this in all (a step has a time limit). */
const LONGEST_TYPING_MS = 80_000
const SHIFTED = /^[A-Z~!@#$%^&*()_+{}|:"<>?]$/

function between(pace: HumanPace, low: number, high: number): number {
  return low + (high - low) * (pace.random ?? Math.random)()
}

/** Waits between `low` and `high` ms, or until Stop. */
export async function pause(
  pace: HumanPace,
  low: number,
  high = low,
): Promise<void> {
  const ms = between(pace, low, high)
  pace.signal?.throwIfAborted()
  if (pace.wait) return pace.wait(ms)
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(pace.signal?.reason)
    }
    const timer = setTimeout(() => {
      pace.signal?.removeEventListener('abort', stop)
      resolve()
    }, ms)
    pace.signal?.addEventListener('abort', stop, { once: true })
  })
}

/**
 * Events sent without waiting for each answer: on a phone's link an answer takes
 * a second, and the pace is this side's clock. The first error is thrown by the
 * next `check`.
 */
function sender() {
  const sent: Promise<unknown>[] = []
  let failed: { error: unknown } | undefined
  return {
    send(event: Promise<unknown>): void {
      sent.push(
        event.catch((error) => {
          failed ??= { error }
        }),
      )
    },
    check(): void {
      if (failed) throw failed.error
    },
    async done(): Promise<void> {
      await Promise.all(sent)
      this.check()
    },
  }
}

/** The wait after a key: longer after a word, a comma or a sentence, now and then a thought. */
function gapAfter(char: string, pace: HumanPace): number {
  // Two dice added: most gaps near the middle, few very short or long.
  const gap = between(pace, 20, 80) + between(pace, 20, 80)
  if (char === '\n') return gap + between(pace, 250, 700)
  if (/[.!?]/.test(char)) return gap + between(pace, 150, 450)
  if (/[,;:]/.test(char)) return gap + between(pace, 60, 200)
  if (char !== ' ') return gap
  return gap + (between(pace, 0, 1) < 0.08 ? between(pace, 250, 600) : 20)
}

/** About what one key takes: its press and the wait after it. */
const KEY_MS = 165

/** Types the text key by key. A line break goes in as text, as in keyboard.ts: never as Enter, which would send a chat box's message. */
export async function humanType(
  session: ProtocolApi,
  text: string,
  pace: HumanPace = {},
): Promise<void> {
  const chars = [...text.replace(/\r\n?/g, '\n')]
  const speed = Math.min(1, LONGEST_TYPING_MS / (chars.length * KEY_MS))
  const events = sender()
  const key = (type: 'keyDown' | 'keyUp', name: string, modifiers = 0) => {
    const { code, keyCode } = getKeyInfo(name)
    events.send(
      session.Input.dispatchKeyEvent({
        type,
        key: name,
        code,
        modifiers,
        windowsVirtualKeyCode: keyCode,
      }),
    )
  }
  let typed = 0
  try {
    for (const char of chars) {
      const shift = SHIFTED.test(char)
      if (char === '\n') {
        events.send(session.Input.insertText({ text: '\n' }))
      } else {
        if (shift) {
          key('keyDown', 'Shift', 8)
          await pause(pace, 25 * speed, 70 * speed)
        }
        key('keyDown', char, shift ? 8 : 0)
        events.send(
          session.Input.dispatchKeyEvent({
            type: 'char',
            text: char,
            key: char,
          }),
        )
        try {
          await pause(pace, 35 * speed, 85 * speed)
        } finally {
          // A stopped run leaves no key down.
          key('keyUp', char, shift ? 8 : 0)
          if (shift) key('keyUp', 'Shift')
        }
      }
      events.check()
      typed++
      if (typed < chars.length) await pause(pace, gapAfter(char, pace) * speed)
    }
    await events.done()
  } catch (error) {
    if (pace.signal?.aborted) throw error
    const why = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Typing stopped after about ${typed} of ${chars.length} characters (${why}). Look at the box before you type the rest.`,
    )
  }
}

/** Selects what the box holds and deletes it, by keys. */
export async function humanClear(
  session: ProtocolApi,
  pace: HumanPace = {},
): Promise<void> {
  await humanPress(session, SELECT_ALL, pace)
  await humanPress(session, 'Backspace', pace)
}

/** A key or a combination, held as long as a finger holds it. */
export async function humanPress(
  session: ProtocolApi,
  key: string,
  pace: HumanPace = {},
): Promise<void> {
  await pause(pace, 90, 260)
  await pressCombo(session, key, () => pause(pace, 40, 110))
}

const smooth = (t: number) => t * t * (3 - 2 * t)

/** The way from one point to another: a slight curve, slow at both ends. Its last point is `to` exactly. */
export function mousePath(
  from: Point,
  to: Point,
  pace: HumanPace = {},
): Point[] {
  const far = Math.hypot(to.x - from.x, to.y - from.y)
  if (far < 1) return [to]
  const steps = Math.round(Math.min(34, 6 + Math.sqrt(far)))
  const control = (part: number, off: number): Point => ({
    x: from.x + (to.x - from.x) * part - (to.y - from.y) * off,
    y: from.y + (to.y - from.y) * part + (to.x - from.x) * off,
  })
  const a = control(0.3, between(pace, -0.12, 0.12))
  const b = control(0.7, between(pace, -0.12, 0.12))
  const path: Point[] = []
  for (let i = 1; i < steps; i++) {
    const t = smooth(i / steps)
    const u = 1 - t
    const mix = (k: 'x' | 'y') =>
      u * u * u * from[k] +
      3 * u * u * t * a[k] +
      3 * u * t * t * b[k] +
      t * t * t * to[k]
    path.push({
      x: Math.max(0, Math.round(mix('x') + between(pace, -0.8, 0.8))),
      y: Math.max(0, Math.round(mix('y') + between(pace, -0.8, 0.8))),
    })
  }
  path.push(to)
  return path
}

/** Moves the mouse there from where it was. */
export async function humanMove(
  session: ProtocolApi,
  from: Point | undefined,
  to: Point,
  pace: HumanPace = {},
): Promise<void> {
  // Never moved on this page: it comes in from somewhere on it.
  const start = from ?? {
    x: Math.max(0, to.x + between(pace, -320, 320)),
    y: Math.max(0, to.y + between(pace, -260, 260)),
  }
  const events = sender()
  for (const { x, y } of mousePath(start, to, pace)) {
    events.send(session.Input.dispatchMouseEvent({ type: 'mouseMoved', x, y }))
    await pause(pace, 9, 24)
    events.check()
  }
  await events.done()
}

/** Goes there, stops for a moment, and presses. */
export async function humanClick(
  session: ProtocolApi,
  from: Point | undefined,
  at: Point,
  button: MouseButton,
  clickCount: number,
  pace: HumanPace = {},
): Promise<void> {
  await humanMove(session, from, at, pace)
  await pause(pace, 70, 220)
  // A double click is two clicks, the second one counted as such.
  for (let count = 1; count <= clickCount; count++) {
    if (count > 1) await pause(pace, 60, 130)
    await pressAt(session, at, button, count, pace)
  }
}

async function pressAt(
  session: ProtocolApi,
  { x, y }: Point,
  button: MouseButton,
  clickCount: number,
  pace: HumanPace,
): Promise<void> {
  const press = { x, y, button, clickCount }
  const down = session.Input.dispatchMouseEvent({
    type: 'mousePressed',
    ...press,
  })
  down.catch(() => {})
  try {
    await pause(pace, 45, 120)
  } finally {
    // A stopped run leaves no button down.
    await Promise.all([
      down,
      session.Input.dispatchMouseEvent({ type: 'mouseReleased', ...press }),
    ])
  }
}
