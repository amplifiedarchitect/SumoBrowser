import { describe, expect, it } from 'bun:test'
import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import { type BatchStep, type StepAnswer, setRemoteBatch } from './batch'
import { clickInOneTrip } from './input/geometry'
import { cursorHitsFromSteps, cursorScanSteps } from './observer/cursor-augment'
import { waitForContent } from './settle'

/** A session whose browser is at the far end of a link that runs batches. */
function farSession(answer: (steps: BatchStep[]) => StepAnswer[] | undefined) {
  const sent: BatchStep[][] = []
  const released: unknown[] = []
  const session = {
    Runtime: {
      releaseObjectGroup: async (params: unknown) => {
        released.push(params)
        return {}
      },
    },
  } as unknown as ProtocolApi
  setRemoteBatch(session, async (steps) => {
    sent.push(steps)
    return answer(steps)
  })
  return { session, sent, released }
}

const ok: StepAnswer = { result: {} }
const notSent: StepAnswer = { error: { message: 'was not sent' } }

const cover = { pollMs: 100, waitMs: 1000 }
const quads = { result: { quads: [[0, 0, 10, 0, 10, 10, 0, 10]] } }
const skipped: StepAnswer = { skipped: true }
const pointAt = (x: number, y: number): StepAnswer => ({
  result: { result: { value: { point: { x, y } } } },
})
const covered: StepAnswer = {
  result: { result: { value: { blocker: 'div#bar' } } },
}

describe('clickInOneTrip', () => {
  it('scrolls, measures, asks the page and presses in one batch', async () => {
    const { session, sent } = farSession(() => [
      { result: { object: { objectId: 'el' } } },
      ok,
      quads,
      pointAt(5, 6),
      skipped,
      skipped,
      skipped,
      ok,
      ok,
      ok,
    ])
    expect(await clickInOneTrip(session, 42, 'left', 1, cover)).toEqual({
      x: 5,
      y: 6,
    })
    expect(sent).toHaveLength(1)
    const steps = sent[0]
    expect(steps.map((step) => step.method)).toEqual([
      'DOM.resolveNode',
      'DOM.scrollIntoViewIfNeeded',
      'DOM.getContentQuads',
      'Runtime.callFunctionOn',
      'Runtime.callFunctionOn',
      'DOM.getContentQuads',
      'Runtime.callFunctionOn',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
      'Input.dispatchMouseEvent',
    ])
    // The probe runs on the element the first step found, with the quads the
    // third step measured.
    expect(steps[3].params?.objectId).toEqual({
      $ref: [0, 'object', 'objectId'],
    })
    expect(steps[3].params?.arguments).toEqual([
      { value: { $ref: [2, 'quads'] } },
    ])
    // Plan B (center, hold still, measure, ask again) only when the first
    // probe gave no point; it asks with the quads measured after centering.
    const clear = { $ref: [3, 'result', 'value', 'point'] }
    expect(steps.slice(4, 7).map((step) => step.unless)).toEqual([
      clear,
      clear,
      clear,
    ])
    expect(steps[4].params?.arguments).toEqual([
      { value: 100 },
      { value: 1000 },
    ])
    expect(steps[4].params?.awaitPromise).toBe(true)
    expect(steps[6].params?.arguments).toEqual([
      { value: { $ref: [5, 'quads'] } },
    ])
    // The mouse goes where the first probe said, else where the second did.
    expect(steps[8].params).toEqual({
      type: 'mousePressed',
      x: {
        $first: [
          { $ref: [3, 'result', 'value', 'point', 'x'] },
          { $ref: [6, 'result', 'value', 'point', 'x'] },
        ],
      },
      y: {
        $first: [
          { $ref: [3, 'result', 'value', 'point', 'y'] },
          { $ref: [6, 'result', 'value', 'point', 'y'] },
        ],
      },
      button: 'left',
      clickCount: 1,
      modifiers: 0,
    })
  })

  it('covered at first: centered and pressed where the second look said, in the same trip', async () => {
    const { session, sent } = farSession(() => [
      { result: { object: { objectId: 'el' } } },
      ok,
      quads,
      covered,
      { result: { result: { value: true } } },
      quads,
      pointAt(7, 8),
      ok,
      ok,
      ok,
    ])
    expect(await clickInOneTrip(session, 42, 'left', 1, cover)).toEqual({
      x: 7,
      y: 8,
    })
    expect(sent).toHaveLength(1)
  })

  it('presses nothing when the element stays covered: the caller goes step by step', async () => {
    const { session } = farSession(() => [
      { result: { object: { objectId: 'el' } } },
      ok,
      quads,
      covered,
      { result: { result: { value: true } } },
      quads,
      covered,
      notSent,
      notSent,
      notSent,
    ])
    expect(await clickInOneTrip(session, 42, 'left', 1, cover)).toBeUndefined()
  })

  it('answers undefined without a batch, when the far end runs none, and when it fails', async () => {
    expect(
      await clickInOneTrip({} as ProtocolApi, 42, 'left', 1, cover),
    ).toBeUndefined()
    expect(
      await clickInOneTrip(
        farSession(() => undefined).session,
        42,
        'left',
        1,
        cover,
      ),
    ).toBeUndefined()
    const { session } = farSession(() => {
      throw new Error('CDP request timeout')
    })
    expect(await clickInOneTrip(session, 42, 'left', 1, cover)).toBeUndefined()
  })

  it('counts a press whose release was never answered as a click', async () => {
    const { session } = farSession(() => [
      { result: { object: { objectId: 'el' } } },
      ok,
      quads,
      pointAt(1, 2),
      skipped,
      skipped,
      skipped,
      ok,
      ok,
      { error: { message: 'the stream ended' } },
    ])
    expect(await clickInOneTrip(session, 42, 'left', 1, cover)).toEqual({
      x: 1,
      y: 2,
    })
  })
})

describe('cursor scan as batch steps', () => {
  it('refers to its own steps wherever it sits in the batch', () => {
    const steps = cursorScanSteps(4)
    expect(steps.map((step) => step.method)).toEqual([
      'Runtime.evaluate',
      'Runtime.getProperties',
      'DOM.describeNode',
    ])
    expect(steps[1].params?.objectId).toEqual({
      $ref: [4, 'result', 'objectId'],
    })
    expect(steps[2].each).toEqual({ $ref: [5, 'result'] })
  })

  it('reads the hits from the answers, skipping an element that is gone', () => {
    const { session, released } = farSession(() => undefined)
    const scan = JSON.stringify([
      { reasons: ['cursor:pointer'], text: 'Add to cart' },
      { reasons: ['onclick'] },
      { reasons: ['tabindex'] },
    ])
    const hits = cursorHitsFromSteps(
      session,
      [
        ok,
        { result: { result: { objectId: 'list' } } },
        {
          result: {
            result: [
              { name: '0', value: { value: scan } },
              { name: '1', value: { objectId: 'a' } },
              { name: '2', value: { objectId: 'b' } },
              { name: '3', value: { objectId: 'c' } },
              { name: 'length', value: { value: 4 } },
            ],
          },
        },
        {
          items: [
            notSent,
            { result: { node: { backendNodeId: 11 } } },
            { error: { message: 'No node with given id' } },
            { result: { node: { backendNodeId: 13 } } },
            notSent,
          ],
        },
      ],
      1,
    )
    expect([...hits.keys()]).toEqual([11, 13])
    expect(hits.get(11)?.text).toBe('Add to cart')
    expect([...(hits.get(13) ?? [])]).toEqual(['tabindex'])
    expect(released).toHaveLength(1)
  })

  it('is empty when the scan found nothing or failed', () => {
    const { session } = farSession(() => undefined)
    const none = cursorHitsFromSteps(
      session,
      [
        { result: { result: { type: 'object', subtype: 'null' } } },
        notSent,
        notSent,
      ],
      0,
    )
    expect(none.size).toBe(0)
    const failed = cursorHitsFromSteps(
      session,
      [{ error: { message: 'boom' } }, notSent, notSent],
      0,
    )
    expect(failed.size).toBe(0)
  })
})

describe('waitForContent over a batch', () => {
  it('makes the world and waits in it in one trip', async () => {
    const { session, sent } = farSession(() => [
      { result: { executionContextId: 77 } },
      { result: { result: { value: true } } },
    ])
    expect(await waitForContent(session, 'frame-1', 2000)).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0][0]).toEqual({
      method: 'Page.createIsolatedWorld',
      params: { frameId: 'frame-1', worldName: 'sumo_settle' },
    })
    expect(sent[0][1].params?.contextId).toEqual({
      $ref: [0, 'executionContextId'],
    })
  })

  it('answers false when the wait gave no content', async () => {
    const { session } = farSession(() => [
      { result: { executionContextId: 77 } },
      { result: { result: { value: false } } },
    ])
    expect(await waitForContent(session, 'frame-1', 2000)).toBe(false)
  })
})
