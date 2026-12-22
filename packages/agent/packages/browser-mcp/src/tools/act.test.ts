import { describe, expect, it } from 'bun:test'
import type { BrowserSession } from '@sumo/browser-core/core/session'
import type { SnapshotDiff } from '@sumo/browser-core/core/snapshot/diff'
import { act } from './act'
import { executeTool } from './framework'

const DIFF: SnapshotDiff = {
  changed: true,
  text: 'DIFF_BODY_MARKER + button "Save" [ref=e1]',
  added: 3,
  removed: 1,
}

// Minimal session: act(kind=focus) only calls input().focus, and the post-action
// diff reads observe().diff() plus pages.getInfo for the origin.
function mockSession(diff: SnapshotDiff): BrowserSession {
  return {
    input: () => ({ focus: async () => {} }),
    observe: () => ({ diff: async () => diff }),
    pages: { getInfo: () => ({ url: 'https://example.com/act' }) },
  } as unknown as BrowserSession
}

function textOf(result: { content?: unknown } | undefined): string {
  if (!Array.isArray(result?.content)) return ''
  return result.content
    .filter(
      (item): item is { type: 'text'; text: string } =>
        typeof item === 'object' &&
        item !== null &&
        'type' in item &&
        (item as { type: unknown }).type === 'text' &&
        'text' in item &&
        typeof (item as { text: unknown }).text === 'string',
    )
    .map((item) => item.text)
    .join('\n')
}

describe('act diff control (#2700)', () => {
  it('includes the full diff by default', async () => {
    const result = await executeTool(
      act,
      { page: 0, kind: 'focus', ref: 'e1' },
      { session: mockSession(DIFF) },
    )
    const text = textOf(result)
    expect(text).toContain('ok (focus)')
    expect(text).toContain('[Page 0 diff]')
    expect(text).toContain('DIFF_BODY_MARKER')
  })

  it('skips the diff entirely for diff="none"', async () => {
    const result = await executeTool(
      act,
      { page: 0, kind: 'focus', ref: 'e1', diff: 'none' },
      { session: mockSession(DIFF) },
    )
    const text = textOf(result)
    expect(text).toContain('ok (focus)')
    expect(text).not.toContain('[Page 0 diff]')
    expect(text).not.toContain('Additional context')
    expect(text).not.toContain('DIFF_BODY_MARKER')
  })

  it('returns change counts only for diff="summary"', async () => {
    const result = await executeTool(
      act,
      { page: 0, kind: 'focus', ref: 'e1', diff: 'summary' },
      { session: mockSession(DIFF) },
    )
    const text = textOf(result)
    expect(text).toContain('[Page 0 diff]')
    expect(text).toContain('3 added, 1 removed')
    expect(text).not.toContain('DIFF_BODY_MARKER')
  })
})

describe('act and JavaScript dialogs', () => {
  type Handler = (params: Record<string, unknown>) => void

  // A page whose Page events the test fires; signals live on pages like the real PageManager.
  async function dialogSession(opts: { clickOpensDialog?: boolean } = {}) {
    const { PageSignals } = await import('@sumo/browser-core/core/page-signals')
    const handlers = new Map<string, Set<Handler>>()
    const fire = (event: string, params: Record<string, unknown>) => {
      for (const handler of handlers.get(event) ?? []) handler(params)
    }
    const pageSession = {
      Page: {
        on: (event: string, handler: Handler) => {
          const set = handlers.get(event) ?? new Set<Handler>()
          handlers.set(event, set)
          set.add(handler)
          return () => set.delete(handler)
        },
      },
    }
    const signals = new PageSignals()
    signals.watch(0, pageSession as never, 'main')
    const answered: boolean[] = []
    const session = {
      input: () => ({
        clickAndReport: () =>
          new Promise<Record<string, never>>((resolve) => {
            if (!opts.clickOpensDialog) return resolve({})
            // The page's click handler calls confirm(): the click's CDP answer
            // only comes once the dialog is answered.
            fire('javascriptDialogOpening', {
              type: 'confirm',
              message: 'Delete this item?',
              url: 'https://shop.example',
            })
            handlers.get('javascriptDialogClosed')?.add(() => resolve({}))
          }),
        handleDialog: async (accept: boolean) => {
          answered.push(accept)
          fire('javascriptDialogClosed', { result: accept })
        },
      }),
      observe: () => ({ diff: async () => DIFF }),
      pages: { getInfo: () => ({ url: 'https://shop.example' }), signals },
    } as unknown as BrowserSession
    return { session, signals, answered, fire }
  }

  it('returns at once when a click opens a dialog, instead of hanging', async () => {
    const { session } = await dialogSession({ clickOpensDialog: true })
    const result = await executeTool(
      act,
      { page: 0, kind: 'click', ref: 'e1', diff: 'none' },
      { session },
    )
    const text = textOf(result)
    expect(text).toContain('confirm dialog is open on page 0')
    expect(text).toContain('Delete this item?')
    expect(text).not.toContain('[Page 0 diff]')
  })

  it('refuses other page work while a dialog is open, and dialog_dismiss answers it', async () => {
    const { session, signals, answered, fire } = await dialogSession()
    fire('javascriptDialogOpening', {
      type: 'alert',
      message: 'Saved',
      url: 'https://shop.example',
    })
    const blocked = await executeTool(
      act,
      { page: 0, kind: 'click', ref: 'e1' },
      { session },
    )
    expect(textOf(blocked)).toContain('alert dialog is open')
    const dismissed = await executeTool(
      act,
      { page: 0, kind: 'dialog_dismiss', diff: 'none' },
      { session },
    )
    expect(textOf(dismissed)).toContain('ok (dialog_dismiss)')
    expect(answered).toEqual([false])
    expect(signals.dialog(0)).toBeNull()
  })

  it('says so when there is no dialog to answer', async () => {
    const { session } = await dialogSession()
    const result = await executeTool(
      act,
      { page: 0, kind: 'dialog_accept' },
      { session },
    )
    expect(textOf(result)).toContain('no dialog is open on page 0')
  })
})
