import { describe, expect, test } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { dispatchDrag } from './mouse'

interface MouseEvent {
  type: string
  x: number
  y: number
  button?: string
  buttons?: number
}

function session(failAt?: number) {
  const events: Array<MouseEvent | 'cancelDragging'> = []
  let inFlight = 0
  let peak = 0
  const api = {
    Input: {
      dispatchMouseEvent: async (e: MouseEvent) => {
        events.push(e)
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 1))
        inFlight--
        if (events.length === failAt) throw new Error('Target closed')
      },
      cancelDragging: async () => {
        events.push('cancelDragging')
      },
    },
  } as unknown as ProtocolApi
  return { api, events, peak: () => peak }
}

describe('dispatchDrag', () => {
  test('holds the left button over several moves, then releases at the target', async () => {
    const s = session()
    await dispatchDrag(s.api, { x: 0, y: 0 }, { x: 100, y: 50 })
    const events = s.events as MouseEvent[]
    expect(events[0]).toEqual({ type: 'mouseMoved', x: 0, y: 0 })
    expect(events[1]).toMatchObject({
      type: 'mousePressed',
      button: 'left',
      buttons: 1,
    })
    const moves = events.slice(2, -1)
    expect(moves.length).toBeGreaterThanOrEqual(3)
    for (const move of moves) {
      expect(move).toMatchObject({
        type: 'mouseMoved',
        button: 'left',
        buttons: 1,
      })
    }
    expect(moves.at(-1)).toMatchObject({ x: 100, y: 50 })
    expect(events.at(-1)).toMatchObject({
      type: 'mouseReleased',
      x: 100,
      y: 50,
      buttons: 0,
    })
  })

  test('each move waits for the one before (Chromium steers a drag from later moves)', async () => {
    const s = session()
    await dispatchDrag(s.api, { x: 0, y: 0 }, { x: 100, y: 50 })
    // Only the opening move and the press go out together.
    expect(s.peak()).toBe(2)
  })

  test('a drag cut short ends the drag and lets the button go', async () => {
    const s = session(4)
    await expect(
      dispatchDrag(s.api, { x: 0, y: 0 }, { x: 100, y: 50 }),
    ).rejects.toThrow('Target closed')
    expect(s.events.at(-2)).toBe('cancelDragging')
    expect(s.events.at(-1)).toMatchObject({
      type: 'mouseReleased',
      buttons: 0,
    })
  })
})
