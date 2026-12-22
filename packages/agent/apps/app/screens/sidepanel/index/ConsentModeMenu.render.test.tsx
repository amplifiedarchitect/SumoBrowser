/**
 * Sumo: the chat footer's Manual / Auto switch shows the mode, and
 * its menu offers both with one line each and picks the one clicked.
 */
import { beforeAll, describe, expect, it } from 'bun:test'
import { parseHTML } from 'linkedom'
import { createElement } from 'react'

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

let menu: typeof import('./ConsentModeMenu')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot

beforeAll(async () => {
  menu = await import('./ConsentModeMenu')
  ;({ act } = await import('react'))
  ;({ createRoot } = await import('react-dom/client'))
})

async function render(element: ReturnType<typeof createElement>) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container as never)
  await act(async () => root.render(element))
  return {
    container,
    unmount: () => act(async () => root.unmount()),
  }
}

describe('Manual / Auto / Social media switch', () => {
  it('the footer button shows the mode, Manual by default', async () => {
    for (const [mode, label] of [
      ['manual', 'Manual'],
      ['auto', 'Auto'],
      ['social', 'Social media'],
    ] as const) {
      const view = await render(
        createElement(menu.ConsentModeMenu, { mode, onChange: () => {} }),
      )
      const button = view.container.querySelector('button')
      expect(button?.textContent).toBe(label)
      expect(button?.getAttribute('data-consent-mode')).toBe(mode)
      await view.unmount()
    }
  })

  it('the menu offers all three, one line each, and marks the current one', async () => {
    const view = await render(
      createElement(menu.ConsentModeOptions, {
        mode: 'manual',
        onChoose: () => {},
      }),
    )
    const items = [
      ...view.container.querySelectorAll('[role="menuitemradio"]'),
    ] as HTMLElement[]
    expect(items.map((item) => item.textContent)).toEqual([
      'ManualAsks before typing or taking action on a site.',
      'Social mediaLike Auto, but limited to human-style clicks, typing and screenshots. Never runs scripts or commands.',
      'AutoCompletes your request without asking. Blocks actions requested only by a web page.',
    ])
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ])
    await view.unmount()
  })

  it('a click picks that mode', async () => {
    const picked: string[] = []
    const view = await render(
      createElement(menu.ConsentModeOptions, {
        mode: 'manual',
        onChoose: (mode) => picked.push(mode),
      }),
    )
    const auto = view.container.querySelectorAll(
      '[role="menuitemradio"]',
    )[2] as HTMLElement
    await act(async () => {
      auto.dispatchEvent(new window.Event('click', { bubbles: true }))
    })
    expect(picked).toEqual(['auto'])
    await view.unmount()
  })
})
