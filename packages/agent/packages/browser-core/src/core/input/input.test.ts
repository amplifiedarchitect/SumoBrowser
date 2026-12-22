import { describe, expect, test } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import type { Observer } from '../observer/observer'
import type { PageManager } from '../pages'
import { Input } from './input'

/*
 * A page with just enough DOM for the in-page functions input.ts sends: the cover
 * probe, the centering scroll, the direct press and the check-state read run for
 * real against these objects, as the browser would run them.
 */
interface FakeElement {
  nodeType: 1
  tagName: string
  id: string
  className: string
  parentNode: unknown
  ownerDocument: unknown
  isConnected: boolean
  [key: string]: unknown
}

function element(
  tagName: string,
  props: Partial<FakeElement> = {},
): FakeElement {
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    id: '',
    className: '',
    parentNode: null,
    ownerDocument: null,
    isConnected: true,
    shadowRoot: null,
    getRootNode() {
      return this.ownerDocument
    },
    closest: () => null,
    matches: () => false,
    ...props,
  }
}

interface Page {
  session: ProtocolApi
  target: FakeElement
  /** Every CDP call, as `Domain.method`, plus the in-page effects. */
  log: string[]
  mouse: Array<{ type: string; x: number; y: number; button?: string }>
  /** What elementFromPoint answers; the target unless a test changes it. */
  hitAt: (x: number, y: number) => FakeElement | null
  probeFails: boolean
  /** What a mouse click does on the page, run on its release. */
  onClick?: () => void
}

// The target's content quad: 200 x 40 at (0, 100); its center is (100, 120).
const QUAD = [0, 100, 200, 100, 200, 140, 0, 140]

function page(): Page {
  const log: string[] = []
  const mouse: Page['mouse'] = []
  const doc: Record<string, unknown> = {
    defaultView: { frameElement: null, innerWidth: 800, innerHeight: 600 },
    elementFromPoint: (x: number, y: number) => state.hitAt(x, y),
  }
  const body = element('body', { parentNode: doc, ownerDocument: doc })
  const target = element('button', {
    id: 'buy',
    parentNode: body,
    ownerDocument: doc,
    focus: () => log.push('focus'),
    click: () => log.push('element.click'),
    scrollIntoView: () => log.push('center'),
  })
  const objects: Record<string, unknown> = { target }
  const run = (fn: string, self: unknown, args: unknown[] = []) =>
    new Function(`return (${fn})`)().apply(self, args)

  const session = {
    DOM: {
      resolveNode: async () => {
        log.push('DOM.resolveNode')
        return { object: { objectId: 'target' } }
      },
      scrollIntoViewIfNeeded: async () => {
        log.push('DOM.scrollIntoViewIfNeeded')
        return {}
      },
      getContentQuads: async () => {
        log.push('DOM.getContentQuads')
        return { quads: [QUAD] }
      },
    },
    Runtime: {
      callFunctionOn: async (params: {
        functionDeclaration: string
        objectId: string
        arguments?: Array<{ value: unknown }>
      }) => {
        log.push('Runtime.callFunctionOn')
        if (state.probeFails && params.functionDeclaration.includes('quads'))
          throw new Error('Cannot find context with specified id')
        const value = run(
          params.functionDeclaration,
          objects[params.objectId],
          (params.arguments ?? []).map((a) => a.value),
        )
        return { result: { value } }
      },
    },
    Input: {
      dispatchMouseEvent: async (e: {
        type: string
        x: number
        y: number
        button?: string
      }) => {
        mouse.push({ type: e.type, x: e.x, y: e.y, button: e.button })
        if (e.type === 'mouseReleased') state.onClick?.()
      },
    },
  } as unknown as ProtocolApi

  const state: Page = {
    session,
    target,
    log,
    mouse,
    hitAt: () => target,
    probeFails: false,
  }
  return state
}

function inputFor(p: Page): Input {
  const observer = {
    resolveRef: async () => ({
      session: p.session,
      backendNodeId: 7,
    }),
  } as unknown as Observer
  const pages = {
    getSession: async () => ({ session: p.session }),
    refresh: async () => undefined,
  } as unknown as PageManager
  return new Input(observer, pages, 1)
}

function pressAt(p: Page): { x: number; y: number } | undefined {
  const press = p.mouse.find((e) => e.type === 'mousePressed')
  return press && { x: press.x, y: press.y }
}

describe('a click checks what is under the click point', () => {
  test('an element nothing covers is clicked at its center, as before', async () => {
    const p = page()
    const result = await inputFor(p).clickAndReport('e1')
    expect(result).toEqual({ point: { x: 100, y: 120 } })
    expect(pressAt(p)).toEqual({ x: 100, y: 120 })
    expect(p.log).not.toContain('element.click')
  })

  test('a sticky header over its center: the click goes to a part still in view', async () => {
    const p = page()
    const header = element('header', { className: 'sticky top' })
    p.hitAt = (_x, y) => (y < 125 ? header : p.target)
    const result = await inputFor(p).clickAndReport('e1')
    expect(result.coveredBy).toBeUndefined()
    const at = pressAt(p)
    expect(at?.y).toBeGreaterThanOrEqual(125)
    expect(at?.y).toBeLessThan(140)
  })

  test('a banner that never goes: the element is clicked directly, and the act says by what', async () => {
    const p = page()
    const banner = element('div', { id: 'cookie-banner' })
    p.hitAt = () => banner
    const result = await inputFor(p).clickAndReport('e1')
    expect(result.coveredBy).toBe('div#cookie-banner')
    expect(result.note).toBe(
      'Covered by div#cookie-banner, so the element was clicked directly. Check the page before you click again.',
    )
    expect(result.point).toBeUndefined()
    // Centered once, then pressed itself; the mouse never went down on the banner.
    expect(p.log).toContain('center')
    expect(p.log.slice(-2)).toEqual(['focus', 'element.click'])
    expect(pressAt(p)).toBeUndefined()
  })

  test('a cover that goes once the element is centered: a normal click, no note', async () => {
    const p = page()
    const banner = element('div', { className: 'modal-fade' })
    p.hitAt = () => (p.log.includes('center') ? p.target : banner)
    const result = await inputFor(p).clickAndReport('e1')
    expect(result).toEqual({ point: { x: 100, y: 120 } })
    expect(pressAt(p)).toEqual({ x: 100, y: 120 })
    expect(p.log).not.toContain('element.click')
  })

  test('a label for the element counts as the element', async () => {
    const p = page()
    const span = element('span')
    span.closest = () => ({ control: p.target, contains: () => false })
    p.hitAt = () => span
    expect(await inputFor(p).clickAndReport('e1')).toEqual({
      point: { x: 100, y: 120 },
    })
  })

  test('a hit test the page cannot answer clicks the center, as before (phone)', async () => {
    const p = page()
    p.probeFails = true
    p.hitAt = () => element('div', { id: 'cover' })
    expect(await inputFor(p).clickAndReport('e1')).toEqual({
      point: { x: 100, y: 120 },
    })
    expect(pressAt(p)).toEqual({ x: 100, y: 120 })
  })

  test('a covered right click still goes to the point, and says it may have missed', async () => {
    const p = page()
    p.hitAt = () => element('div', { id: 'cookie-banner' })
    const result = await inputFor(p).clickAndReport('e1', { button: 'right' })
    expect(pressAt(p)).toEqual({ x: 100, y: 120 })
    expect(result.note).toBe(
      'Covered by div#cookie-banner; the click may have landed on that instead.',
    )
    expect(p.log).not.toContain('element.click')
  })

  test('a direct press the page does not answer is never sent again', async () => {
    const p = page()
    p.hitAt = () => element('div', { id: 'cookie-banner' })
    p.target.click = () => {
      p.log.push('element.click')
      throw new Error('Inspected target navigated or closed')
    }
    const result = await inputFor(p).clickAndReport('e1')
    expect(result.note).toBe(
      'Covered by div#cookie-banner, so the element was clicked directly, but the page did not answer. Check the page before you click again.',
    )
    expect(p.log.filter((e) => e === 'element.click')).toHaveLength(1)
    expect(pressAt(p)).toBeUndefined()
  })

  test('a covered element that is disabled is refused, not pressed', async () => {
    const p = page()
    p.target.matches = (selector: string) => selector === ':disabled'
    p.hitAt = () => element('div', { id: 'cookie-banner' })
    await expect(inputFor(p).clickAndReport('e1')).rejects.toThrow(
      'The element is disabled. Covered by div#cookie-banner.',
    )
    expect(p.log).not.toContain('element.click')
  })
})

/** The target as a custom control whose state lives in its attributes. */
function ariaControl(p: Page, role: string, checked: string): void {
  const attrs: Record<string, string> = { role, 'aria-checked': checked }
  p.target.tagName = 'DIV'
  p.target.getAttribute = (name: string) => attrs[name] ?? null
  p.onClick = () => {
    attrs['aria-checked'] = attrs['aria-checked'] === 'true' ? 'false' : 'true'
  }
}

function clicks(p: Page): number {
  return p.mouse.filter((e) => e.type === 'mousePressed').length
}

describe('check and uncheck read the real state', () => {
  test('a switch that is already on is left on, not clicked off', async () => {
    const p = page()
    ariaControl(p, 'switch', 'true')
    expect(await inputFor(p).check('e1')).toBe(true)
    expect(clicks(p)).toBe(0)
  })

  test('a switch that is off is clicked once and reads on after', async () => {
    const p = page()
    ariaControl(p, 'switch', 'false')
    expect(await inputFor(p).check('e1')).toBe(true)
    expect(clicks(p)).toBe(1)
  })

  test('a label reads as the checkbox it names', async () => {
    const p = page()
    const box = element('input', { type: 'checkbox', checked: true })
    p.target.tagName = 'LABEL'
    p.target.control = box
    expect(await inputFor(p).check('e1')).toBe(true)
    expect(clicks(p)).toBe(0)
    p.onClick = () => {
      box.checked = !box.checked
    }
    expect(await inputFor(p).uncheck('e1')).toBe(false)
    expect(clicks(p)).toBe(1)
    expect(box.checked).toBe(false)
  })

  test('a wrapper around one hidden checkbox reads as that checkbox', async () => {
    const p = page()
    const box = element('input', { type: 'checkbox', checked: true })
    p.target.tagName = 'DIV'
    p.target.getAttribute = () => null
    p.target.querySelectorAll = () => [box]
    expect(await inputFor(p).check('e1')).toBe(true)
    expect(clicks(p)).toBe(0)
  })

  test('a radio button is never unchecked', async () => {
    const p = page()
    ariaControl(p, 'radio', 'true')
    await expect(inputFor(p).uncheck('e1')).rejects.toThrow(
      'A radio button cannot be unchecked.',
    )
    expect(clicks(p)).toBe(0)
  })

  test('a click the page ignores is reported, not called a success', async () => {
    const p = page()
    ariaControl(p, 'checkbox', 'false')
    p.onClick = undefined
    await expect(inputFor(p).check('e1')).rejects.toThrow(
      'Clicking it did not make it checked.',
    )
  })

  test('a control with no state keeps the old rule: check clicks, uncheck leaves', async () => {
    const p = page()
    p.target.getAttribute = () => null
    expect(await inputFor(p).check('e1')).toBe(true)
    expect(clicks(p)).toBe(1)
    expect(await inputFor(p).uncheck('e1')).toBe(false)
    expect(clicks(p)).toBe(1)
  })
})
