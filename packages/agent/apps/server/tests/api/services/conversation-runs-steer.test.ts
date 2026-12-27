/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a silent run is reported stuck, never dropped; a message sent during
 * a run joins it instead of being refused.
 */

import { describe, expect, it } from 'bun:test'
import type { UIMessageChunk } from 'ai'
import {
  createTurnSteering,
  guessSteerIntent,
  steeringText,
} from '../../../src/agent/turn-steering'
import {
  ConversationRunNotFoundError,
  ConversationRuns,
} from '../../../src/api/services/conversation-runs'

function controlledSource() {
  let controller!: ReadableStreamDefaultController<UIMessageChunk>
  const stream = new ReadableStream<UIMessageChunk>({
    start(next) {
      controller = next
    },
  })
  return {
    stream,
    write: (chunk: UIMessageChunk) => controller.enqueue(chunk),
    close: () => controller.close(),
  }
}

function dataChunks(chunks: UIMessageChunk[], type: string) {
  return chunks.filter((chunk) => chunk.type === type) as unknown as Array<{
    id: string
    data: Record<string, unknown>
  }>
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('A1: a silent run is reported stuck, never stopped', () => {
  it('reports stuck after the silence, clears it when the run moves, and never aborts', async () => {
    let now = 0
    const runs = new ConversationRuns({
      stuckAfterMs: 1_000,
      stuckCheckMs: 5,
      now: () => now,
    })
    const source = controlledSource()
    let aborted = false
    await runs.start({
      conversationId: 'c1',
      messages: [],
      createStream: (signal) => {
        signal.addEventListener('abort', () => {
          aborted = true
        })
        return source.stream
      },
    })
    source.write({ type: 'start' })
    source.write({ type: 'start-step' })
    source.write({
      type: 'tool-input-start',
      toolCallId: 't1',
      toolName: 'navigate',
    })
    await settle()

    // Ten minutes of nothing (the clock is faked): a notice, not a stop.
    now = 600_000
    await Bun.sleep(30)
    const view = runs.subscribe('c1').getReader()
    const replay: UIMessageChunk[] = []
    while (replay.length < 4) {
      const { value } = await view.read()
      if (value) replay.push(value)
    }
    const stuck = dataChunks(replay, 'data-run-stuck')
    expect(stuck).toHaveLength(1)
    expect(stuck[0].data).toMatchObject({
      cleared: false,
      step: 0,
      tool: 'navigate',
    })
    expect(runs.getSnapshot('c1')?.status).toBe('running')
    expect(aborted).toBe(false)

    // It moves again: the same notice id comes back cleared.
    source.write({ type: 'tool-output-available', toolCallId: 't1', output: 1 })
    const next: UIMessageChunk[] = []
    while (!next.some((chunk) => chunk.type === 'data-run-stuck')) {
      const { value } = await view.read()
      if (value) next.push(value)
    }
    const cleared = dataChunks(next, 'data-run-stuck')[0]
    expect(cleared.id).toBe(stuck[0].id)
    expect(cleared.data.cleared).toBe(true)

    source.write({ type: 'finish' })
    source.close()
    await view.cancel()
  })
})

describe('A5/A7: messages sent during a run', () => {
  it('queues a note, shows it at once, and hands it to the next step as delivered', async () => {
    const runs = new ConversationRuns({ stuckAfterMs: 0 })
    const source = controlledSource()
    const { runId } = await runs.start({
      conversationId: 'c2',
      messages: [],
      createStream: () => source.stream,
    })
    source.write({ type: 'start' })
    source.write({ type: 'start-step' })
    source.write({ type: 'finish-step' })
    await settle()

    const queued = runs.steer('c2', {
      text: 'the folder is D:\\photos',
      intent: 'add',
    })
    expect(queued.runId).toBe(runId)

    const taken = runs.takeSteering('c2', runId)
    expect(taken.map((note) => note.text)).toEqual(['the folder is D:\\photos'])
    // Taken once: the next step gets nothing new.
    expect(runs.takeSteering('c2', runId)).toEqual([])
    // A stale run id takes nothing.
    runs.steer('c2', { text: 'x', intent: 'add' })
    expect(runs.takeSteering('c2', 'another-run')).toEqual([])

    source.write({ type: 'finish' })
    source.close()
    const chunks: UIMessageChunk[] = []
    for await (const chunk of runs.subscribe('c2')) chunks.push(chunk)
    const notes = dataChunks(chunks, 'data-steer')
    const first = notes.filter((note) => note.id === queued.id)
    expect(first.map((note) => note.data.status)).toEqual([
      'queued',
      'delivered',
    ])
    expect(first[1].data.step).toBe(1)
  })

  it('refuses a note when no turn runs (the panel sends a normal message)', () => {
    const runs = new ConversationRuns({ stuckAfterMs: 0 })
    expect(() => runs.steer('none', { text: 'hi', intent: 'add' })).toThrow(
      ConversationRunNotFoundError,
    )
  })

  it('every note of the turn rides at the end of each later step', () => {
    const steering = createTurnSteering()
    const queue: Array<{ id: string; text: string; intent: 'add' | 'pivot' }> =
      []
    steering.setSource(() => queue.splice(0))
    const base = [{ role: 'user' as const, content: 'make a game' }]

    expect(steering.prepare(base, [])).toEqual(base)
    queue.push({ id: 'a', text: 'use canvas', intent: 'add' })
    const step2 = steering.prepare(base, [{}])
    expect(step2).toHaveLength(2)
    expect(String(step2[1].content)).toContain('use canvas')
    expect(String(step2[1].content)).toContain('Keep going')
    // Step 3 has no new note: the earlier one is still there.
    const step3 = steering.prepare(base, [{}, {}])
    expect(String(step3[1].content)).toContain('use canvas')

    queue.push({ id: 'b', text: 'make it a puzzle instead', intent: 'pivot' })
    const step4 = steering.prepare(base, [{}, {}, {}])
    expect(String(step4[1].content)).toContain('CHANGE OF COURSE')
    expect(String(step4[1].content)).toContain('stop the approach')
  })

  it('guesses intent: additions add, contradictions are a pivot to confirm', () => {
    expect(guessSteerIntent('also make it blue')).toBe('add')
    expect(guessSteerIntent("one more thing: here's the folder")).toBe('add')
    expect(guessSteerIntent('stop, do this instead')).toBe('pivot')
    expect(guessSteerIntent('scratch that, use Python')).toBe('pivot')
    expect(steeringText([{ id: '1', text: 'x', intent: 'add' }])).toContain(
      'does not change the goal',
    )
  })
})

describe('A3: closing the tab a running chat was sent from', () => {
  it("guards the run's own tabs while it runs, and clears them when it ends", async () => {
    const lists: number[][] = []
    const runs = new ConversationRuns({
      stuckAfterMs: 0,
      onGuardedTabsChanged: (tabs) => {
        lists.push(tabs)
      },
    })
    const source = controlledSource()
    await runs.start({
      conversationId: 'c3',
      messages: [],
      panelTabIds: [21],
      createStream: () => source.stream,
    })
    // A tab the agent opened is the agent's: closing it asks nothing.
    runs.activeRun('c3')?.associateTabs([22])
    expect(lists.at(-1)).toEqual([21])
    source.write({ type: 'finish' })
    source.close()
    await runs.subscribe('c3').cancel()
    for (let i = 0; i < 20 && lists.at(-1)?.length; i++) await settle()
    expect(lists.at(-1)).toEqual([])
  })

  it('stops the run cleanly when its own tab closes (the browser asked first)', async () => {
    const runs = new ConversationRuns({
      stuckAfterMs: 0,
      onGuardedTabsChanged: () => {},
    })
    const source = controlledSource()
    let aborted = false
    await runs.start({
      conversationId: 'c4',
      messages: [],
      panelTabIds: [31],
      createStream: (signal) => {
        signal.addEventListener('abort', () => {
          aborted = true
        })
        return source.stream
      },
    })
    runs.activeRun('c4')?.associateTabs([32])
    // The agent's own tab closing does not stop it.
    runs.removePanelTab(32)
    await settle()
    expect(aborted).toBe(false)
    runs.removePanelTab(31)
    for (
      let i = 0;
      i < 50 && runs.getSnapshot('c4')?.status === 'running';
      i++
    ) {
      await settle()
    }
    expect(aborted).toBe(true)
    expect(runs.getSnapshot('c4')?.status).toBe('aborted')
  })

  it('tells the chat the page the run works in, once per page', async () => {
    const runs = new ConversationRuns()
    let source!: ReadableStreamDefaultController<UIMessageChunk>
    await runs.start({
      conversationId: 'c1',
      messages: [],
      createStream: async () =>
        new ReadableStream<UIMessageChunk>({
          start: (controller) => {
            source = controller
          },
        }),
    })
    const run = runs.activeRun('c1')
    run?.notePage('https://a.example/')
    run?.notePage('https://a.example/')
    run?.notePage('https://b.example/')
    const view = runs.subscribe('c1').getReader()
    const seen: unknown[] = []
    while (seen.length < 2) {
      const { value } = await view.read()
      if (value?.type === 'data-run-page') seen.push(value.data)
    }
    expect(seen).toEqual([
      { url: 'https://a.example/' },
      { url: 'https://b.example/' },
    ])
    source.close()
  })
})
