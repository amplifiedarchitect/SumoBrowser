import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { remoteBatch } from '../batch'
import type { Observer } from '../observer/observer'
import type { PageManager } from '../pages'
import {
  aimClick,
  type ClickAim,
  callOnElement,
  centerElement,
  clickInOneTrip,
  focusElement,
  getContentQuads,
  getElementCenter,
  getInputValue,
  jsClick,
  type Point,
  pressElement,
  resolveElement,
  scrollIntoView,
} from './geometry'
import {
  type HumanPace,
  humanClear,
  humanClick,
  humanMove,
  humanPress,
  humanType,
} from './human'
import { clearField, pressCombo, typeText } from './keyboard'
import {
  dispatchClick,
  dispatchDrag,
  dispatchHover,
  dispatchScroll,
  type MouseButton,
} from './mouse'

export interface ClickOptions {
  button?: MouseButton | string
  clickCount?: number
}

export interface ClickResult {
  /** Where the mouse clicked, in the element's frame; absent when the element was clicked directly. */
  point?: Point
  /** What covered the element when the mouse could not reach it, e.g. `div#cookie-banner`. */
  coveredBy?: string
  /** One short line for the model when the click did not go the plain way. */
  note?: string
}

export interface DragResult {
  from: { x: number; y: number }
  to: { x: number; y: number }
}

/** How long a click waits for a cover to go and the element to stop moving. */
const COVER_WAIT_MS = 1000
const COVER_POLL_MS = 100

/** How long check/uncheck wait for a clicked control to show its new state. */
const CHECK_SETTLE_MS = 500
const CHECK_POLL_MS = 50

export type ScrollDirection = 'up' | 'down' | 'left' | 'right'

const SELECT_OPTION_FN = `function(val){
  for(var i=0;i<this.options.length;i++){
    if(this.options[i].value===val||this.options[i].textContent.trim()===val){
      this.selectedIndex=i;
      this.dispatchEvent(new Event('change',{bubbles:true}));
      return this.options[i].textContent.trim();
    }
  }
  return null;
}`

interface CheckState {
  checked: boolean
  radio: boolean
  /** The control left the document, typically replaced by a re-render. */
  detached?: boolean
}

/**
 * A control's checked state, or null when it has none. A label reads as the
 * control it names. A native checkbox or radio reports `checked` (its
 * indeterminate look sits over that); a custom one, a switch included, reports
 * `aria-checked`, where "mixed" counts as unchecked. A wrapper around exactly one
 * control reads as that control.
 */
const CHECK_STATE_FN = `function(){
  var read=function(el){
    if(el.tagName==='INPUT'&&(el.type==='checkbox'||el.type==='radio'))return {checked:el.checked,radio:el.type==='radio'};
    var aria=el.getAttribute?el.getAttribute('aria-checked'):null;
    if(aria!=='true'&&aria!=='false'&&aria!=='mixed')return null;
    var role=(el.getAttribute('role')||'').trim().split(/\\s+/)[0];
    return {checked:aria==='true',radio:role==='radio'||role==='menuitemradio'};
  };
  var el=this.tagName==='LABEL'&&this.control?this.control:this;
  if(!el.isConnected)return {checked:false,radio:false,detached:true};
  var state=read(el);
  if(state||!el.querySelectorAll)return state;
  var inner=el.querySelectorAll('input[type=checkbox],input[type=radio],[aria-checked]');
  return inner.length===1?read(inner[0]):null;
}`

async function readCheckState(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<CheckState | null> {
  const state = await callOnElement(session, backendNodeId, CHECK_STATE_FN)
  return (state as CheckState | null | undefined) ?? null
}

/** A person's hand on one page: how fast it goes, and where its mouse is. */
export interface Hand {
  pace: HumanPace
  mouse: { at?: Point }
}

/**
 * The action layer over a page's refs. Mouse/scroll dispatch on the element's (frame) session
 * in that session's coordinates; keyboard dispatches on the page session against whatever the
 * focus moved to — the asymmetry CDP requires for OOPIFs (a no-op on the main frame).
 */
export class Input {
  constructor(
    private readonly observer: Observer,
    private readonly pages: PageManager,
    private readonly pageId: number,
    /** Set: input at a point, typing and keys go at a person's pace (human.ts). */
    private readonly hand?: Hand,
  ) {}

  async click(ref: string, opts: ClickOptions = {}): Promise<void> {
    await this.clickAndReport(ref, opts)
  }

  /** click, answering where it went and, when the element was covered, by what. */
  async clickAndReport(
    ref: string,
    opts: ClickOptions = {},
  ): Promise<ClickResult> {
    const { session, backendNodeId } = await this.observer.resolveRef(ref)
    return this.clickNode(session, backendNodeId, opts)
  }

  async clickBackendNode(
    backendNodeId: number,
    opts: ClickOptions = {},
  ): Promise<ClickResult> {
    return this.withPageSessionRetry((session) =>
      this.clickNode(session, backendNodeId, opts),
    )
  }

  async clickAt(x: number, y: number, opts: ClickOptions = {}): Promise<void> {
    if (this.hand) {
      return this.handClick(
        this.hand,
        { x, y },
        mouseButton(opts.button),
        opts.clickCount ?? 1,
      )
    }
    await this.withPageSessionRetry((session) =>
      dispatchClick(
        session,
        x,
        y,
        mouseButton(opts.button),
        opts.clickCount ?? 1,
        0,
      ),
    )
  }

  async hoverAt(x: number, y: number): Promise<void> {
    if (this.hand) return this.handMove(this.hand, { x, y })
    await this.withPageSessionRetry((session) => dispatchHover(session, x, y))
  }

  async typeAt(
    x: number,
    y: number,
    text: string,
    clear = false,
  ): Promise<void> {
    if (this.hand) {
      const { pace } = this.hand
      await this.handClick(this.hand, { x, y }, 'left', 1)
      const session = await this.pageSession()
      if (clear) await humanClear(session, pace)
      return humanType(session, text, pace)
    }
    await this.withPageSessionRetry(async (session) => {
      await dispatchClick(session, x, y, 'left', 1, 0)
      if (clear) await clearField(session)
      await typeText(session, text)
    })
  }

  async dragAt(
    from: { x: number; y: number },
    to: { x: number; y: number },
  ): Promise<void> {
    if (this.hand) {
      const { pace, mouse } = this.hand
      await this.handMove(this.hand, from)
      await dispatchDrag(await this.pageSession(), from, to, pace)
      mouse.at = to
      return
    }
    await this.withPageSessionRetry((session) =>
      dispatchDrag(session, from, to),
    )
  }

  /**
   * A click, as a person makes it. Nothing here is sent again after an error, as
   * the fast paths are: half of it may have reached the page.
   */
  private async handClick(
    { pace, mouse }: Hand,
    at: Point,
    button: MouseButton,
    clickCount: number,
  ): Promise<void> {
    const session = await this.pageSession()
    // A phone has no mouse to move: a finger comes down on the spot.
    const from = remoteBatch(session) ? at : mouse.at
    await humanClick(session, from, at, button, clickCount, pace)
    mouse.at = at
  }

  private async handMove({ pace, mouse }: Hand, to: Point): Promise<void> {
    const session = await this.pageSession()
    await humanMove(session, remoteBatch(session) ? to : mouse.at, to, pace)
    mouse.at = to
  }

  /**
   * Clicks where the element itself gets the click. When something covers it (a
   * cookie banner, a sticky header, a modal), waits briefly for the cover to go,
   * then presses the element directly and says so, never the cover.
   */
  private async clickNode(
    session: ProtocolApi,
    backendNodeId: number,
    opts: ClickOptions = {},
  ): Promise<ClickResult> {
    const button = mouseButton(opts.button)
    const clickCount = opts.clickCount ?? 1
    // A phone's browser: the whole click in one trip when nothing covers it.
    const clicked = await clickInOneTrip(
      session,
      backendNodeId,
      button,
      clickCount,
      { pollMs: COVER_POLL_MS, waitMs: COVER_WAIT_MS },
    )
    if (clicked) return { point: clicked }

    // Sent together: the scroll, then the quads it leaves the element with.
    const element = resolveElement(session, backendNodeId)
    const scrolled = scrollIntoView(session, backendNodeId)
    const quads = getContentQuads(session, backendNodeId)
    await scrolled
    const objectId = await element
    let aim: ClickAim
    try {
      aim = await aimClick(session, backendNodeId, objectId, quads)
      if (!aim.point) {
        aim = await waitOutCover(session, backendNodeId, objectId)
      }
    } catch {
      // No geometry (hidden/zero-size) — fall back to a synthetic DOM click.
      await jsClick(session, backendNodeId)
      return {}
    }

    if (aim.point) {
      await dispatchClick(
        session,
        aim.point.x,
        aim.point.y,
        button,
        clickCount,
        0,
      )
      return { point: aim.point }
    }

    const cover = aim.blocker ? `Covered by ${aim.blocker}` : 'Out of view'
    if (button !== 'left' || clickCount !== 1) {
      // A direct press is one left click; anything else goes where it went before.
      const { x, y } = aim.center
      await dispatchClick(session, x, y, button, clickCount, 0)
      return {
        point: aim.center,
        coveredBy: aim.blocker,
        note: `${cover}; the click may have landed on that instead.`,
      }
    }
    let refused: Awaited<ReturnType<typeof pressElement>>
    try {
      refused = await pressElement(session, backendNodeId, objectId)
    } catch {
      // The press may have run (a click that navigates loses its answer), so it
      // is never sent again, by mouse or otherwise.
      return {
        coveredBy: aim.blocker,
        note: `${cover}, so the element was clicked directly, but the page did not answer. Check the page before you click again.`,
      }
    }
    if (refused === 'detached') {
      throw new Error('The element is gone. Take a new snapshot.')
    }
    if (refused === 'disabled') {
      throw new Error(`The element is disabled. ${cover}.`)
    }
    return {
      coveredBy: aim.blocker,
      note: `${cover}, so the element was clicked directly. Check the page before you click again.`,
    }
  }

  async hover(ref: string): Promise<void> {
    const { session, backendNodeId } = await this.observer.resolveRef(ref)
    await this.hoverNode(session, backendNodeId)
  }

  async hoverBackendNode(
    backendNodeId: number,
  ): Promise<{ x: number; y: number }> {
    return this.withPageSessionRetry((session) =>
      this.hoverNode(session, backendNodeId),
    )
  }

  private async hoverNode(
    session: ProtocolApi,
    backendNodeId: number,
  ): Promise<{ x: number; y: number }> {
    await scrollIntoView(session, backendNodeId)
    const { x, y } = await getElementCenter(session, backendNodeId)
    await dispatchHover(session, x, y)
    return { x, y }
  }

  async fill(
    ref: string,
    value: string,
    opts: { clear?: boolean } = {},
  ): Promise<void> {
    const { session, backendNodeId } = await this.observer.resolveRef(ref)
    await this.fillNode(session, backendNodeId, value, opts)
  }

  async fillBackendNode(
    backendNodeId: number,
    value: string,
    opts: { clear?: boolean } = {},
  ): Promise<{ x: number; y: number } | undefined> {
    return this.withPageSessionRetry((session) =>
      this.fillNode(session, backendNodeId, value, opts),
    )
  }

  private async fillNode(
    session: ProtocolApi,
    backendNodeId: number,
    value: string,
    opts: { clear?: boolean } = {},
  ): Promise<{ x: number; y: number } | undefined> {
    await scrollIntoView(session, backendNodeId)

    // A real click is the most reliable way to focus shadow-DOM/custom inputs.
    let coords: { x: number; y: number } | undefined
    try {
      coords = await getElementCenter(session, backendNodeId)
      await dispatchClick(session, coords.x, coords.y, 'left', 1, 0)
    } catch {
      await focusElement(session, backendNodeId)
    }

    const keys = await this.pageSession()
    if (opts.clear !== false) {
      await clearField(keys)
      if (coords && (await getInputValue(session, backendNodeId))) {
        // Still populated — triple-click to select all, then overwrite.
        await dispatchClick(session, coords.x, coords.y, 'left', 3, 0)
      }
    }
    await typeText(keys, value)
    return coords
  }

  async focus(ref: string): Promise<void> {
    const { session, backendNodeId } = await this.observer.resolveRef(ref)
    await scrollIntoView(session, backendNodeId)
    await focusElement(session, backendNodeId)
  }

  async type(text: string): Promise<void> {
    if (this.hand) {
      return humanType(await this.pageSession(), text, this.hand.pace)
    }
    await this.withPageSessionRetry((session) => typeText(session, text))
  }

  async press(key: string): Promise<void> {
    if (this.hand) {
      return humanPress(await this.pageSession(), key, this.hand.pace)
    }
    await this.withPageSessionRetry((session) => pressCombo(session, key))
  }

  async selectOption(ref: string, value: string): Promise<string | null> {
    const { session, backendNodeId } = await this.observer.resolveRef(ref)
    return this.selectBackendNodeWithSession(session, backendNodeId, value)
  }

  async selectBackendNode(
    backendNodeId: number,
    value: string,
  ): Promise<string | null> {
    return this.withPageSessionRetry((session) =>
      this.selectBackendNodeWithSession(session, backendNodeId, value),
    )
  }

  private async selectBackendNodeWithSession(
    session: ProtocolApi,
    backendNodeId: number,
    value: string,
  ): Promise<string | null> {
    const selected = await callOnElement(
      session,
      backendNodeId,
      SELECT_OPTION_FN,
      [value],
    )
    return (selected as string | null) ?? null
  }

  async check(ref: string): Promise<boolean> {
    const { session, backendNodeId } = await this.observer.resolveRef(ref)
    return this.setChecked(session, backendNodeId, true)
  }

  async uncheck(ref: string): Promise<boolean> {
    const { session, backendNodeId } = await this.observer.resolveRef(ref)
    return this.setChecked(session, backendNodeId, false)
  }

  /**
   * Clicks the control only when it is not already in the wanted state, then
   * confirms the click changed it. A switch that is on reads `aria-checked`, not
   * `checked`, so reading `checked` alone would click it off. A control with no
   * state to read: check clicks it once, uncheck leaves it.
   */
  private async setChecked(
    session: ProtocolApi,
    backendNodeId: number,
    wanted: boolean,
  ): Promise<boolean> {
    const before = await readCheckState(session, backendNodeId)
    if (!before) {
      if (wanted) await this.clickNode(session, backendNodeId)
      return wanted
    }
    if (before.checked === wanted) return wanted
    if (before.radio && !wanted) {
      throw new Error(
        'A radio button cannot be unchecked. Check another option in its group instead.',
      )
    }
    await this.clickNode(session, backendNodeId)
    // A framework can apply the new state a tick after the click, so look a few times.
    const deadline = Date.now() + CHECK_SETTLE_MS
    for (;;) {
      // The click landed. A control the page replaced, or a page that moved on,
      // cannot report; an error would only invite a retry that flips it back.
      const after = await readCheckState(session, backendNodeId).catch(
        () => null,
      )
      if (!after || after.detached || after.checked === wanted) return wanted
      if (Date.now() >= deadline) {
        throw new Error(
          `Clicking it did not make it ${wanted ? 'checked' : 'unchecked'}. The page may ignore the click; take a new snapshot.`,
        )
      }
      await new Promise((resolve) => setTimeout(resolve, CHECK_POLL_MS))
    }
  }

  async focusBackendNode(backendNodeId: number): Promise<void> {
    await this.withPageSessionRetry(async (session) => {
      await scrollIntoView(session, backendNodeId)
      await focusElement(session, backendNodeId)
    })
  }

  async checkBackendNode(backendNodeId: number): Promise<boolean> {
    return this.withPageSessionRetry((session) =>
      this.setChecked(session, backendNodeId, true),
    )
  }

  async uncheckBackendNode(backendNodeId: number): Promise<boolean> {
    return this.withPageSessionRetry((session) =>
      this.setChecked(session, backendNodeId, false),
    )
  }

  async uploadFile(ref: string, files: string[]): Promise<void>
  async uploadFile(backendNodeId: number, files: string[]): Promise<void>
  async uploadFile(target: string | number, files: string[]): Promise<void> {
    if (typeof target === 'string') {
      const { session, backendNodeId } = await this.observer.resolveRef(target)
      await session.DOM.setFileInputFiles({ files, backendNodeId })
      return
    }

    await this.withPageSessionRetry((session) =>
      session.DOM.setFileInputFiles({ files, backendNodeId: target }),
    )
  }

  async handleDialog(accept: boolean, promptText?: string): Promise<void> {
    await this.withPageSessionRetry((session) =>
      session.Page.handleJavaScriptDialog({
        accept,
        ...(promptText !== undefined && { promptText }),
      }),
    )
  }

  async drag(sourceRef: string, targetRef: string): Promise<DragResult> {
    const source = await this.observer.resolveRef(sourceRef)
    const target = await this.observer.resolveRef(targetRef)
    if (source.session !== target.session) {
      throw new Error('Drag across frame sessions is not supported.')
    }

    await scrollIntoView(source.session, source.backendNodeId)
    await scrollIntoView(target.session, target.backendNodeId)
    const from = await getElementCenter(source.session, source.backendNodeId)
    const to = await getElementCenter(target.session, target.backendNodeId)
    await dispatchDrag(source.session, from, to)
    return { from, to }
  }

  async dragBackendNode(
    sourceBackendNodeId: number,
    target: { element?: number; x?: number; y?: number },
  ): Promise<DragResult> {
    return this.withPageSessionRetry(async (session) => {
      await scrollIntoView(session, sourceBackendNodeId)
      const from = await getElementCenter(session, sourceBackendNodeId)

      let to: { x: number; y: number }
      if (target.element !== undefined) {
        to = await getElementCenter(session, target.element)
      } else if (target.x !== undefined && target.y !== undefined) {
        to = { x: target.x, y: target.y }
      } else {
        throw new Error(
          'Provide either target element or both targetX and targetY.',
        )
      }

      await dispatchDrag(session, from, to)
      return { from, to }
    })
  }

  async scroll(
    direction: ScrollDirection,
    amount = 3,
    ref?: string,
  ): Promise<void> {
    const pixels = amount * 120
    const deltaX =
      direction === 'left' ? -pixels : direction === 'right' ? pixels : 0
    const deltaY =
      direction === 'up' ? -pixels : direction === 'down' ? pixels : 0
    if (deltaX === 0 && deltaY === 0) return

    if (ref) {
      const { session, backendNodeId } = await this.observer.resolveRef(ref)
      const { x, y } = await getElementCenter(session, backendNodeId)
      await dispatchScroll(session, x, y, deltaX, deltaY)
      return
    }

    const session = await this.pageSession()
    const metrics = await session.Page.getLayoutMetrics()
    const x = metrics.layoutViewport.clientWidth / 2
    const y = metrics.layoutViewport.clientHeight / 2
    await dispatchScroll(session, x, y, deltaX, deltaY)
  }

  async scrollLegacy(
    direction: string,
    amount: number,
    backendNodeId?: number,
  ): Promise<void> {
    const pixels = amount * 120
    const deltaX =
      direction === 'left' ? -pixels : direction === 'right' ? pixels : 0
    const deltaY =
      direction === 'up' ? -pixels : direction === 'down' ? pixels : 0
    if (deltaX === 0 && deltaY === 0) return

    await this.withPageSessionRetry(async (session) => {
      let x: number
      let y: number
      if (backendNodeId !== undefined) {
        const center = await getElementCenter(session, backendNodeId)
        x = center.x
        y = center.y
      } else {
        const metrics = await session.Page.getLayoutMetrics()
        x = metrics.layoutViewport.clientWidth / 2
        y = metrics.layoutViewport.clientHeight / 2
      }

      const before =
        backendNodeId === undefined
          ? await getWindowScrollPosition(session)
          : undefined
      await dispatchScroll(session, x, y, deltaX, deltaY)
      if (before === undefined) return

      const after = await getWindowScrollPosition(session)
      if (didScrollInExpectedDirection(before, after, deltaX, deltaY)) return

      await fallbackWindowScroll(session, deltaX, deltaY)
    })
  }

  private async pageSession(): Promise<ProtocolApi> {
    return (await this.pages.getSession(this.pageId)).session
  }

  /** Reacquires the page session once after transient CDP reconnect errors. */
  private async withPageSessionRetry<T>(
    action: (session: ProtocolApi) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await action(await this.pageSession())
      } catch (error) {
        if (attempt > 0 || !isRetryableCdpSessionError(error)) throw error
        await this.pages.refresh(this.pageId).catch(() => undefined)
      }
    }
  }
}

function mouseButton(button: ClickOptions['button']): MouseButton {
  if (button === 'middle' || button === 'right') return button
  return 'left'
}

/**
 * A cover often goes by itself (a banner sliding off, a modal fading out), and a
 * sticky header can hide an element the browser scrolled to the edge. Centers the
 * element once, then looks again until it is clear and has stopped moving, or the
 * budget is spent. At least one look follows the centering, however slow the link.
 */
async function waitOutCover(
  session: ProtocolApi,
  backendNodeId: number,
  objectId: string | undefined,
): Promise<ClickAim> {
  // Sent together, like the first aim: the scroll, then the quads after it.
  const centered = centerElement(session, objectId)
  let asked: Promise<number[][]> | undefined = getContentQuads(
    session,
    backendNodeId,
  )
  await centered
  const deadline = Date.now() + COVER_WAIT_MS
  let last: Point | undefined
  for (;;) {
    const now = await aimClick(session, backendNodeId, objectId, asked)
    asked = undefined
    const settled = !!now.point && !!last && samePoint(now.point, last)
    if (settled || Date.now() >= deadline) return now
    last = now.point
    await new Promise((resolve) => setTimeout(resolve, COVER_POLL_MS))
  }
}

function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1
}

function isRetryableCdpSessionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes('CDP not connected') ||
    message.includes('No target with given id') ||
    message.includes('No session with given id') ||
    message.includes('Session with given id not found')
  )
}

async function getWindowScrollPosition(
  session: ProtocolApi,
): Promise<{ x: number; y: number }> {
  const result = await session.Runtime.evaluate({
    expression:
      '({ x: window.scrollX ?? window.pageXOffset ?? 0, y: window.scrollY ?? window.pageYOffset ?? 0 })',
    returnByValue: true,
  })
  const value = (result.result?.value ?? {}) as { x?: number; y?: number }
  return {
    x: typeof value.x === 'number' ? value.x : 0,
    y: typeof value.y === 'number' ? value.y : 0,
  }
}

function didScrollInExpectedDirection(
  before: { x: number; y: number },
  after: { x: number; y: number },
  deltaX: number,
  deltaY: number,
): boolean {
  if (deltaX > 0 && after.x > before.x) return true
  if (deltaX < 0 && after.x < before.x) return true
  if (deltaY > 0 && after.y > before.y) return true
  if (deltaY < 0 && after.y < before.y) return true
  return false
}

async function fallbackWindowScroll(
  session: ProtocolApi,
  deltaX: number,
  deltaY: number,
): Promise<void> {
  await session.Runtime.evaluate({
    expression: `window.scrollBy(${deltaX}, ${deltaY})`,
    returnByValue: true,
  })
}
