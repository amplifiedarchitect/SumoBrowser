/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type {
  ConversationPanelAssignments,
  ConversationRunStatus,
} from '@sumo/shared/schemas/conversation-panels'
import type { UIMessage, UIMessageChunk } from 'ai'
import type { SteerIntent, SteerNote } from '../../agent/turn-steering'

export type { ConversationRunStatus } from '@sumo/shared/schemas/conversation-panels'

const DEFAULT_PANEL_ASSIGNMENTS_HEARTBEAT_MS = 5_000
/**
 * Sumo: a run that sends nothing for this long is reported as
 * stuck to its panels. It is never stopped or disconnected for it: the user
 * picks Keep waiting or Stop and resume. A local model reading a long prompt
 * is silent for minutes, so the bar is high.
 */
const DEFAULT_STUCK_AFTER_MS = 10 * 60_000
const DEFAULT_STUCK_CHECK_MS = 15_000

/** The stuck notice of a run, as its panels read it (`data-run-stuck`). */
export interface RunStuckData {
  /** True when the run moved again: the notice goes away. */
  cleared: boolean
  /** Steps finished when it went silent. */
  step: number
  /** The tool it was in, if any. */
  tool?: string
  silentMs: number
}

/** A message sent during a run, as its panels read it (`data-steer`). */
export interface SteerNoteData {
  text: string
  intent: SteerIntent
  status: 'queued' | 'delivered'
  /** The step it joined (delivered only). */
  step?: number
}

export interface ConversationRunSnapshot {
  conversationId: string
  runId: string
  status: ConversationRunStatus
  messages: UIMessage[]
  chunkCount: number
}

export interface ConversationTabGroupPresentation {
  /** Stable title used if this conversation creates browser tabs. */
  title: string
  /** Stable identity input used to choose a Chrome tab-group color. */
  colorKey: string
}

export interface StartConversationRunInput {
  conversationId: string
  messages: UIMessage[]
  /** Chrome tab ids whose panels should display this run immediately. */
  panelTabIds?: readonly number[]
  /** Sumo: tabs the user linked in the assistant window. */
  linkedTabIds?: readonly number[]
  /** Scheduled work executes normally but must not open or group visible tabs. */
  panelsVisible?: boolean
  tabGroup?: ConversationTabGroupPresentation
  createStream: (
    signal: AbortSignal,
    runId: string,
    updateMessages: (messages: UIMessage[]) => boolean,
  ) => ReadableStream<UIMessageChunk> | Promise<ReadableStream<UIMessageChunk>>
}

export interface StartedConversationRun {
  runId: string
  /** Settles when the run ends: completed, failed, or stopped. */
  finished: Promise<void>
}

/**
 * A request-scoped capability pinned to the run that authorized a tool call.
 * Its mutations become no-ops after that run finishes or is replaced.
 */
export interface ActiveConversationRun {
  readonly conversationId: string
  readonly runId: string
  readonly panelsVisible: boolean
  readonly tabGroup: ConversationTabGroupPresentation | undefined
  /** Sumo: the tabs the chat was sent from; its group starts with them. */
  readonly homeTabIds: readonly number[]
  /** Sumo: tabs the user linked when sending; they join the group. */
  readonly linkedTabIds: readonly number[]
  /** Aborts browser work when the user stops this exact run. */
  readonly signal: AbortSignal
  /** Binds tabs created by this run and requests their initial panel open. */
  associateTabs(tabIds: readonly number[]): boolean
  /** Tells the run's chat the address of the page it works in (`data-run-page`). */
  notePage(url: string): void
}

export interface ConversationRunActivity {
  beginChatStream(): void
  endChatStream(): void
}

interface ConversationRunRecord {
  conversationId: string
  runId: string
  status: ConversationRunStatus
  messages: UIMessage[]
  chunks: UIMessageChunk[]
  panelsVisible: boolean
  tabGroup?: ConversationTabGroupPresentation
  abortController: AbortController
  reader?: ReadableStreamDefaultReader<UIMessageChunk>
  subscribers: Set<ReadableStreamDefaultController<UIMessageChunk>>
  sawErrorChunk: boolean
  ended: boolean
  deleting: boolean
  activityStarted: boolean
  preparedResolved: boolean
  prepared: Promise<void>
  resolvePrepared: () => void
  finished: Promise<void>
  resolveFinished: () => void
  /** Sumo: when the run last sent anything. */
  lastActivityAt: number
  /** Steps finished so far (finish-step chunks). */
  steps: number
  /** The tool call in progress, if any. */
  tool?: string
  stuckShown: boolean
  watchdog?: ReturnType<typeof setInterval>
  /** Sumo: messages sent during the run, not yet in a step. */
  steering: SteerNote[]
  /**
   * Sumo: the tabs the run's chat was sent from (its panels' own tabs,
   * not tabs the agent opened). Closing one asks first, then stops the run.
   */
  homeTabs: Set<number>
  /** The page its chat was last told of. */
  page?: string
  /** Sumo: tabs linked in the assistant window when it was sent. */
  linkedTabIds: readonly number[]
}

/** What a tab's panel shows: a run, or a thread from before a restart. */
type PanelOwner = Pick<
  ConversationRunRecord,
  'conversationId' | 'runId' | 'status' | 'homeTabs'
>

interface PanelAssignmentsSubscriber {
  controller: ReadableStreamDefaultController<ConversationPanelAssignments>
  heartbeat?: ReturnType<typeof setInterval>
}

interface ConversationRunsDeps {
  activity?: ConversationRunActivity
  /** Lower values heal clients faster at the cost of more loopback traffic. */
  panelAssignmentsHeartbeatMs?: number
  /** Silence before a run is reported stuck. */
  stuckAfterMs?: number
  stuckCheckMs?: number
  now?: () => number
  /**
   * Sumo: the tabs whose close asks first (every running turn's home
   * tabs), each time the list changes. The browser guards them
   * (CDP Browser.setAgentRunTabs).
   */
  onGuardedTabsChanged?: (tabIds: number[]) => Promise<void> | void
}

export class ConversationRunAlreadyActiveError extends Error {
  constructor() {
    super('A conversation run is already active')
    this.name = 'ConversationRunAlreadyActiveError'
  }
}

export class ConversationRunNotFoundError extends Error {
  constructor() {
    super('Conversation run not found')
    this.name = 'ConversationRunNotFoundError'
  }
}

/**
 * Owns execution, replay, cancellation, and the panel projection for every
 * conversation. Panel entries point directly at run records, so status cannot
 * drift between a separate “presence” service and the stream being rendered.
 */
export class ConversationRuns {
  private readonly runs = new Map<string, ConversationRunRecord>()
  private readonly panelByTab = new Map<number, PanelOwner>()
  private readonly autoOpenByTab = new Map<number, string>()
  private readonly panelSubscribers = new Set<PanelAssignmentsSubscriber>()
  /**
   * This process's id on every panel table it sends. The table
   * lives in memory: after a restart the panels can tell an empty table from
   * a new server apart from runs removed on purpose, and keep their threads.
   */
  private readonly serverInstanceId = crypto.randomUUID()

  constructor(private readonly deps: ConversationRunsDeps = {}) {}

  async start(
    input: StartConversationRunInput,
  ): Promise<StartedConversationRun> {
    const existing = this.runs.get(input.conversationId)
    if (existing?.status === 'running' || existing?.deleting) {
      throw new ConversationRunAlreadyActiveError()
    }

    let resolveFinished!: () => void
    let resolvePrepared!: () => void
    const prepared = new Promise<void>((resolve) => {
      resolvePrepared = resolve
    })
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve
    })
    const record: ConversationRunRecord = {
      conversationId: input.conversationId,
      runId: crypto.randomUUID(),
      status: 'running',
      messages: [...input.messages],
      chunks: [],
      panelsVisible: input.panelsVisible ?? true,
      // Keep the first useful presentation across turns. If no tab was opened
      // until a later turn, its eventual group still describes the conversation
      // rather than only the latest prompt.
      tabGroup: existing?.tabGroup ?? input.tabGroup,
      abortController: new AbortController(),
      subscribers: new Set(),
      sawErrorChunk: false,
      ended: false,
      deleting: false,
      activityStarted: false,
      preparedResolved: false,
      prepared,
      resolvePrepared,
      finished,
      resolveFinished,
      lastActivityAt: this.now(),
      steps: 0,
      stuckShown: false,
      steering: [],
      homeTabs: new Set(
        input.panelsVisible === false ? [] : (input.panelTabIds ?? []),
      ),
      linkedTabIds:
        input.panelsVisible === false ? [] : [...(input.linkedTabIds ?? [])],
    }

    // Install before any provider/MCP preparation awaits. This both rejects a
    // concurrent POST and gives loopback MCP calls an authoritative active run.
    this.runs.set(input.conversationId, record)
    this.deps.activity?.beginChatStream()
    record.activityStarted = true
    const panelled = [...this.panelByTab.values()].includes(record)
    this.attachInitialPanels(record, input.panelTabIds ?? [])
    this.startWatchdog(record)
    // History marks running threads: a start with no panel tab is news
    // too (one with a tab was just published by attachInitialPanels).
    if (
      record.panelsVisible &&
      !panelled &&
      ![...this.panelByTab.values()].includes(record)
    ) {
      this.publishPanelAssignments()
    }

    try {
      const stream = await input.createStream(
        record.abortController.signal,
        record.runId,
        (messages) =>
          this.updateMessages(record.conversationId, record.runId, messages),
      )
      record.reader = stream.getReader()
      // Stream factories publish canonical display messages before returning.
      // Release `/state` hydration only after that handoff is complete.
      this.markPrepared(record)
      if (record.abortController.signal.aborted) {
        await record.reader.cancel(record.abortController.signal.reason)
        await this.finish(record, 'aborted')
      } else {
        void this.pump(record)
      }
      return { runId: record.runId, finished: record.finished }
    } catch (error) {
      await this.finish(
        record,
        record.abortController.signal.aborted ? 'aborted' : 'failed',
      )
      throw error
    }
  }

  /** Replays buffered chunks, then attaches to the same live ordered stream. */
  subscribe(
    conversationId: string,
    runId?: string,
  ): ReadableStream<UIMessageChunk> {
    const record = this.runs.get(conversationId)
    if (!record || (runId !== undefined && record.runId !== runId)) {
      throw new ConversationRunNotFoundError()
    }
    let subscriber: ReadableStreamDefaultController<UIMessageChunk> | undefined

    return new ReadableStream<UIMessageChunk>({
      start: (controller) => {
        subscriber = controller
        for (const chunk of record.chunks) controller.enqueue(chunk)
        if (record.status === 'running') {
          record.subscribers.add(controller)
        } else {
          controller.close()
        }
      },
      // An HTTP response or panel is only a view. Explicit `stop` is the sole
      // operation allowed to cancel the provider and its browser tool calls.
      cancel: () => {
        if (subscriber) record.subscribers.delete(subscriber)
      },
    })
  }

  /**
   * Streams the complete current assignment set immediately, on each change,
   * and periodically so a client can repair transient browser-side failures.
   */
  subscribePanelAssignments(): ReadableStream<ConversationPanelAssignments> {
    let subscriber: PanelAssignmentsSubscriber | undefined
    return new ReadableStream<ConversationPanelAssignments>({
      start: (controller) => {
        subscriber = { controller }
        this.panelSubscribers.add(subscriber)
        this.enqueuePanelAssignments(subscriber)
        subscriber.heartbeat = setInterval(() => {
          // Sumo: an undelivered guard list goes again.
          this.publishGuardedTabs()
          if (subscriber) this.enqueuePanelAssignments(subscriber)
        }, this.deps.panelAssignmentsHeartbeatMs ??
          DEFAULT_PANEL_ASSIGNMENTS_HEARTBEAT_MS)
      },
      cancel: () => {
        if (subscriber) this.removePanelAssignmentsSubscriber(subscriber)
      },
    })
  }

  /** Pins the exact live record so a late tool effect cannot mutate a later run. */
  activeRun(conversationId: string): ActiveConversationRun | undefined {
    const record = this.runs.get(conversationId)
    if (record?.status !== 'running' || record.abortController.signal.aborted) {
      return undefined
    }
    return {
      conversationId: record.conversationId,
      runId: record.runId,
      panelsVisible: record.panelsVisible,
      tabGroup: record.tabGroup,
      homeTabIds: [...record.homeTabs],
      linkedTabIds: record.linkedTabIds,
      signal: record.abortController.signal,
      associateTabs: (tabIds) => this.associateTabs(record, tabIds),
      notePage: (url) => {
        if (record.status !== 'running' || record.page === url) return
        record.page = url
        this.publish(record, pageChunk(record, url))
      },
    }
  }

  async stop(conversationId: string): Promise<boolean> {
    const record = this.runs.get(conversationId)
    if (record?.status !== 'running') return false

    const reason = new DOMException('Conversation stopped', 'AbortError')
    record.abortController.abort(reason)
    // Provider/MCP construction may still create resources after this call.
    // The stream factory owns unwinding them; finish only once it returns.
    if (!record.reader) return true

    await record.reader.cancel(reason).catch(() => undefined)
    await this.finish(record, 'aborted')
    return true
  }

  /**
   * Sumo: queues a message for the running turn; it joins the turn at
   * its next step (takeSteering). The panels see it at once as queued.
   * Throws ConversationRunNotFoundError when no turn runs.
   */
  steer(
    conversationId: string,
    note: { text: string; intent: SteerIntent },
  ): { runId: string; id: string } {
    const record = this.runs.get(conversationId)
    if (
      record?.status !== 'running' ||
      record.abortController.signal.aborted ||
      record.deleting
    ) {
      throw new ConversationRunNotFoundError()
    }
    const queued: SteerNote = {
      id: `steer-${crypto.randomUUID()}`,
      text: note.text,
      intent: note.intent,
    }
    record.steering.push(queued)
    this.publish(record, steerChunk(queued, 'queued'))
    return { runId: record.runId, id: queued.id }
  }

  /** The notes queued for this run since the last call; each shows as delivered. */
  takeSteering(conversationId: string, runId: string): SteerNote[] {
    const record = this.runs.get(conversationId)
    if (!record || record.runId !== runId || record.steering.length === 0) {
      return []
    }
    const taken = record.steering
    record.steering = []
    for (const note of taken) {
      this.publish(record, steerChunk(note, 'delivered', record.steps))
    }
    return taken
  }

  async delete(conversationId: string): Promise<boolean> {
    const record = this.runs.get(conversationId)
    // Prevent a replacement turn until late stream construction has unwound.
    if (record) record.deleting = true
    // Retire routing before waiting for provider cancellation. Panels must not
    // reattach to a conversation while its asynchronous teardown is unwinding.
    let panelsChanged = false
    for (const [tabId, owner] of this.panelByTab) {
      if (owner.conversationId !== conversationId) continue
      this.panelByTab.delete(tabId)
      this.autoOpenByTab.delete(tabId)
      panelsChanged = true
    }
    if (panelsChanged) this.publishPanelAssignments()
    if (!record) return false
    if (record.status === 'running') await this.stop(conversationId)
    await record.finished
    if (this.runs.get(conversationId) !== record) return false

    this.runs.delete(conversationId)
    return true
  }

  getSnapshot(conversationId: string): ConversationRunSnapshot | undefined {
    const record = this.runs.get(conversationId)
    if (!record) return undefined
    return this.snapshot(record)
  }

  /**
   * Waits only for provider/agent preparation, never for the full model run.
   * This closes the panel-open race where an immediate mapping precedes loaded
   * conversation history.
   */
  async getPreparedSnapshot(
    conversationId: string,
  ): Promise<ConversationRunSnapshot | undefined> {
    while (true) {
      const record = this.runs.get(conversationId)
      if (!record) return undefined
      await record.prepared
      if (this.runs.get(conversationId) === record) {
        return this.snapshot(record)
      }
    }
  }

  private snapshot(record: ConversationRunRecord): ConversationRunSnapshot {
    return {
      conversationId: record.conversationId,
      runId: record.runId,
      status: record.status,
      messages: [...record.messages],
      chunkCount: record.chunks.length,
    }
  }

  updateMessages(
    conversationId: string,
    runId: string,
    messages: UIMessage[],
  ): boolean {
    const record = this.runs.get(conversationId)
    if (!record || record.runId !== runId) return false
    record.messages = [...messages]
    return true
  }

  private attachInitialPanels(
    record: ConversationRunRecord,
    requestedTabIds: readonly number[],
  ): void {
    if (!record.panelsVisible) return
    const tabIds = new Set(requestedTabIds)
    // A later turn wakes every tab still mapped to this conversation. A tab
    // claimed by another conversation is absent unless explicitly requested.
    for (const [tabId, owner] of this.panelByTab) {
      if (owner.conversationId === record.conversationId) tabIds.add(tabId)
    }
    if (tabIds.size === 0) return
    for (const tabId of tabIds) {
      if (
        this.panelByTab.get(tabId)?.conversationId !== record.conversationId
      ) {
        this.autoOpenByTab.delete(tabId)
      }
      this.panelByTab.set(tabId, record)
    }
    this.publishPanelAssignments()
  }

  private associateTabs(
    record: ConversationRunRecord,
    tabIds: readonly number[],
  ): boolean {
    if (
      !record.panelsVisible ||
      record.status !== 'running' ||
      record.deleting ||
      record.abortController.signal.aborted ||
      this.runs.get(record.conversationId) !== record
    ) {
      return false
    }

    let changed = false
    for (const tabId of tabIds) {
      if (!Number.isInteger(tabId) || tabId < 0) continue
      if (this.panelByTab.get(tabId) === record) continue
      this.panelByTab.set(tabId, record)
      this.autoOpenByTab.set(tabId, crypto.randomUUID())
      changed = true
    }
    if (changed) this.publishPanelAssignments()
    return true
  }

  /**
   * A conversation's tabs, found again after a restart: their panels show its
   * thread. A tab that shows another conversation keeps it.
   */
  restorePanels(conversationId: string, tabIds: readonly number[]): void {
    const run = this.runs.get(conversationId)
    if (run && (!run.panelsVisible || run.deleting)) return
    const owner: PanelOwner = run ?? {
      conversationId,
      runId: crypto.randomUUID(),
      status: 'completed',
      homeTabs: new Set(),
    }
    const free = tabIds.filter((tabId) => !this.panelByTab.has(tabId))
    for (const tabId of free) this.panelByTab.set(tabId, owner)
    if (free.length > 0) this.publishPanelAssignments()
  }

  removePanelTab(tabId: number): void {
    this.autoOpenByTab.delete(tabId)
    const owner = this.panelByTab.get(tabId)
    if (this.panelByTab.delete(tabId)) this.publishPanelAssignments()
    // Sumo: the user closed the tab the running chat was sent from (the
    // browser asked first). The run stops cleanly: its thread is kept with
    // the stopped note, and Try again goes on from it.
    if (owner?.status === 'running' && owner.homeTabs.delete(tabId)) {
      const stillOpen = [...owner.homeTabs].some(
        (home) => this.panelByTab.get(home) === owner,
      )
      if (!stillOpen) void this.stop(owner.conversationId)
    }
  }

  private currentPanelAssignments(): ConversationPanelAssignments {
    return {
      serverInstanceId: this.serverInstanceId,
      assignments: [...this.panelByTab.entries()]
        .map(([tabId, record]) => ({
          tabId,
          conversationId: record.conversationId,
          runId: record.runId,
          status: record.status,
          ...(this.autoOpenByTab.has(tabId) && {
            autoOpenId: this.autoOpenByTab.get(tabId),
          }),
        }))
        .sort((a, b) => a.tabId - b.tabId),
      running: [...this.runs.values()]
        // Scheduled work stays out of panel state, here too.
        .filter((record) => record.status === 'running' && record.panelsVisible)
        .map((record) => ({
          conversationId: record.conversationId,
          runId: record.runId,
        })),
    }
  }

  private publishPanelAssignments(): void {
    this.publishGuardedTabs()
    const assignments = this.currentPanelAssignments()
    for (const subscriber of [...this.panelSubscribers]) {
      this.enqueuePanelAssignments(subscriber, assignments)
    }
  }

  private enqueuePanelAssignments(
    subscriber: PanelAssignmentsSubscriber,
    assignments = this.currentPanelAssignments(),
  ): void {
    try {
      subscriber.controller.enqueue(assignments)
    } catch {
      this.removePanelAssignmentsSubscriber(subscriber)
    }
  }

  private removePanelAssignmentsSubscriber(
    subscriber: PanelAssignmentsSubscriber,
  ): void {
    // The timer belongs to this HTTP stream. Clearing it on cancellation avoids
    // retaining a dead controller and the run graph behind its closure.
    if (subscriber.heartbeat) clearInterval(subscriber.heartbeat)
    this.panelSubscribers.delete(subscriber)
    subscriber.heartbeat = undefined
  }

  private async pump(record: ConversationRunRecord): Promise<void> {
    const reader = record.reader
    if (!reader) return
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value.type === 'error') record.sawErrorChunk = true
        this.noteActivity(record, value)
        this.publish(record, value)
      }
      await this.finish(
        record,
        record.abortController.signal.aborted
          ? 'aborted'
          : record.sawErrorChunk
            ? 'failed'
            : 'completed',
      )
    } catch {
      await this.finish(
        record,
        record.abortController.signal.aborted ? 'aborted' : 'failed',
      )
    } finally {
      reader.releaseLock()
    }
  }

  private async finish(
    record: ConversationRunRecord,
    status: Exclude<ConversationRunStatus, 'running'>,
  ): Promise<void> {
    if (record.ended) return
    record.ended = true
    record.status = status
    if (record.watchdog) clearInterval(record.watchdog)
    record.watchdog = undefined
    record.steering = []
    // Setup failures have no stream-return point, but panel hydration must still
    // resolve to the visible failed/aborted state instead of hanging forever.
    this.markPrepared(record)
    for (const subscriber of record.subscribers) {
      try {
        subscriber.close()
      } catch {
        // A detached HTTP response may already have closed its controller.
      }
    }
    record.subscribers.clear()

    // Every end is news to history's running marks, panel tab or not;
    // scheduled work stays out of panel state.
    if (
      record.panelsVisible ||
      [...this.panelByTab.values()].includes(record)
    ) {
      this.publishPanelAssignments()
    }
    try {
      if (record.activityStarted) this.deps.activity?.endChatStream()
    } finally {
      record.resolveFinished()
    }
  }

  // Nothing sent yet: the first heartbeat sends the list (an empty one after
  // a restart clears what an earlier server left guarded).
  private lastGuarded = '\u0000unsent'

  /** Sumo: the home tabs of every running turn, sent when they change. */
  private publishGuardedTabs(): void {
    if (!this.deps.onGuardedTabsChanged) return
    const tabs = [...this.panelByTab.entries()]
      .filter(
        ([tabId, record]) =>
          record.status === 'running' && record.homeTabs.has(tabId),
      )
      .map(([tabId]) => tabId)
      .sort((a, b) => a - b)
    const key = tabs.join(',')
    if (key === this.lastGuarded) return
    this.lastGuarded = key
    const retry = () => {
      // Not delivered (the browser was not connected yet): the next
      // heartbeat sends it again.
      if (this.lastGuarded === key) this.lastGuarded = '\u0000unsent'
    }
    try {
      void Promise.resolve(this.deps.onGuardedTabsChanged(tabs)).catch(retry)
    } catch {
      retry()
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** Buffers a chunk for replay and hands it to every live view. */
  private publish(record: ConversationRunRecord, chunk: UIMessageChunk): void {
    record.chunks.push(chunk)
    for (const subscriber of [...record.subscribers]) {
      try {
        subscriber.enqueue(chunk)
      } catch {
        record.subscribers.delete(subscriber)
      }
    }
  }

  private noteActivity(
    record: ConversationRunRecord,
    chunk: UIMessageChunk,
  ): void {
    record.lastActivityAt = this.now()
    if (chunk.type === 'finish-step') record.steps++
    if (chunk.type === 'tool-input-start') record.tool = chunk.toolName
    if (
      chunk.type === 'tool-output-available' ||
      chunk.type === 'tool-output-error' ||
      chunk.type === 'finish-step'
    ) {
      record.tool = undefined
    }
    if (record.stuckShown) {
      record.stuckShown = false
      this.publish(record, stuckChunk(record, 0, true))
    }
  }

  /**
   * Sumo: reports a silent run to its panels; never stops it. The
   * notice clears itself when the run sends anything again.
   */
  private startWatchdog(record: ConversationRunRecord): void {
    const after = this.deps.stuckAfterMs ?? DEFAULT_STUCK_AFTER_MS
    if (after <= 0) return
    const every = this.deps.stuckCheckMs ?? DEFAULT_STUCK_CHECK_MS
    record.watchdog = setInterval(() => {
      if (record.status !== 'running' || record.stuckShown) return
      const silent = this.now() - record.lastActivityAt
      if (silent < after) return
      record.stuckShown = true
      this.publish(record, stuckChunk(record, silent, false))
    }, every)
    // A watchdog never keeps the process alive on its own.
    ;(record.watchdog as { unref?: () => void }).unref?.()
  }

  private markPrepared(record: ConversationRunRecord): void {
    if (record.preparedResolved) return
    record.preparedResolved = true
    record.resolvePrepared()
  }
}

function steerChunk(
  note: SteerNote,
  status: SteerNoteData['status'],
  step?: number,
): UIMessageChunk {
  const data: SteerNoteData = {
    text: note.text,
    intent: note.intent,
    status,
    ...(step !== undefined ? { step } : {}),
  }
  return { type: 'data-steer', id: note.id, data } as UIMessageChunk
}

function pageChunk(record: ConversationRunRecord, url: string): UIMessageChunk {
  return {
    type: 'data-run-page',
    id: `page-${record.runId}`,
    data: { url },
    transient: true,
  } as UIMessageChunk
}

function stuckChunk(
  record: ConversationRunRecord,
  silentMs: number,
  cleared: boolean,
): UIMessageChunk {
  const data: RunStuckData = {
    cleared,
    step: record.steps,
    ...(record.tool ? { tool: record.tool } : {}),
    silentMs,
  }
  return {
    type: 'data-run-stuck',
    id: `stuck-${record.runId}`,
    data,
  } as UIMessageChunk
}
