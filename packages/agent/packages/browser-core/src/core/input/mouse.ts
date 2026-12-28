import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { type HumanPace, mousePath, type Point, pause } from './human'

/*
 * A click sends its mouse events back to back and waits for them together:
 * one session delivers them in order, and each awaited
 * event cost a round trip, about a second on the phone link. A drag cannot do
 * this past its press; see dispatchDrag.
 */

export type MouseButton = 'left' | 'middle' | 'right'

export async function dispatchClick(
  session: ProtocolApi,
  x: number,
  y: number,
  button: MouseButton,
  clickCount: number,
  modifiers: number,
): Promise<void> {
  await Promise.all([
    session.Input.dispatchMouseEvent({ type: 'mouseMoved', x, y }),
    session.Input.dispatchMouseEvent({
      type: 'mousePressed',
      x,
      y,
      button,
      clickCount,
      modifiers,
    }),
    session.Input.dispatchMouseEvent({
      type: 'mouseReleased',
      x,
      y,
      button,
      clickCount,
      modifiers,
    }),
  ])
}

export async function dispatchHover(
  session: ProtocolApi,
  x: number,
  y: number,
): Promise<void> {
  await session.Input.dispatchMouseEvent({ type: 'mouseMoved', x, y })
}

export async function dispatchScroll(
  session: ProtocolApi,
  x: number,
  y: number,
  deltaX: number,
  deltaY: number,
): Promise<void> {
  await session.Input.dispatchMouseEvent({
    type: 'mouseWheel',
    x,
    y,
    deltaX,
    deltaY,
  })
}

/** Mouse moves a drag takes between press and release. */
const DRAG_STEPS = 5

function evenPath(from: Point, to: Point): Point[] {
  return Array.from({ length: DRAG_STEPS }, (_, i) => {
    const part = (i + 1) / DRAG_STEPS
    return {
      x: from.x + (to.x - from.x) * part,
      y: from.y + (to.y - from.y) * part,
    }
  })
}

/*
 * A drag holds the left button over several moves. Blink starts a drag only
 * from a move that reports the button down, so every move carries `buttons: 1`
 * (bare moves are hovers, and drag-and-drop lists never see a drag). Unlike a click, each move waits for the browser's answer: once a
 * move starts an HTML drag, Chromium steers it from the moves that come after,
 * and moves already on their way to the page would be lost to it. The press and
 * the first move to the source still go out together.
 */
export async function dispatchDrag(
  session: ProtocolApi,
  from: { x: number; y: number },
  to: { x: number; y: number },
  pace?: HumanPace,
): Promise<void> {
  await Promise.all([
    session.Input.dispatchMouseEvent({
      type: 'mouseMoved',
      x: from.x,
      y: from.y,
    }),
    session.Input.dispatchMouseEvent({
      type: 'mousePressed',
      x: from.x,
      y: from.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    }),
  ])
  let at = from
  try {
    for (const point of pace ? mousePath(from, to, pace) : evenPath(from, to)) {
      if (pace) await pause(pace, 9, 24)
      at = point
      await session.Input.dispatchMouseEvent({
        type: 'mouseMoved',
        x: at.x,
        y: at.y,
        button: 'left',
        buttons: 1,
      })
    }
    await releaseLeft(session, to)
  } catch (error) {
    // A drag cut short leaves the button down, and the page would read every
    // later move as part of it. End the drag, release, then report the error.
    await session.Input.cancelDragging().catch(() => undefined)
    await releaseLeft(session, at).catch(() => undefined)
    throw error
  }
}

function releaseLeft(
  session: ProtocolApi,
  at: { x: number; y: number },
): Promise<void> {
  return session.Input.dispatchMouseEvent({
    type: 'mouseReleased',
    x: at.x,
    y: at.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  })
}
