import type { ProtocolApi } from '@sumo/cdp-protocol/protocol-api'
import {
  type BatchStep,
  type RunBatch,
  remoteBatch,
  stepResult,
} from '../batch'
import type { FrameId } from '../connection'
import type { PageManager } from '../pages'
import type { SeenLinks } from '../seen-links'
import { diffSnapshotObservations, type SnapshotDiff } from '../snapshot/diff'
import { type DocumentId, RefMap } from '../snapshot/refs'
import { renderSnapshot } from '../snapshot/render'
import { fetchAxTree } from './ax-tree'
import {
  cursorHitsFromSteps,
  cursorScanSteps,
  findCursorHits,
} from './cursor-augment'
import type { FrameRegistry } from './frames'
import { type ResolvedElement, resolveRefEntry } from './resolve'

const MAX_FRAME_DEPTH = 5
const MAX_STABLE_CAPTURE_ATTEMPTS = 3

export interface SnapshotResult {
  text: string
  refs: RefMap
  url: string
}

interface MainFrameState {
  url: string
  documentId?: DocumentId
  frameDocuments: Map<FrameId | undefined, DocumentId>
}

interface RefScope {
  documentId: DocumentId
  url: string
}

interface CaptureResult extends SnapshotResult {
  scope?: RefScope
}

interface FrameData {
  session: ProtocolApi
  nodes: Awaited<ReturnType<typeof fetchAxTree>>
  cursorHits: Map<number, string[]>
  documentId: DocumentId | undefined
}

/** Marks a promise as handled now; whoever awaits it later still sees its error. */
function handled<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => {})
  return promise
}

interface FrameTreeNode {
  frame: {
    id: FrameId
    loaderId?: string
    url?: string
    urlFragment?: string
  }
  childFrames?: FrameTreeNode[]
}

/** Per-page snapshot, ref, and diff state for one Sumo page id. */
export class Observer {
  private baseline?: { text: string; url: string }
  private refs = new RefMap()
  private refScope?: RefScope

  constructor(
    private readonly pages: PageManager,
    private readonly frames: FrameRegistry,
    private readonly pageId: number,
    private readonly links?: SeenLinks,
  ) {}

  async snapshot(): Promise<SnapshotResult> {
    const result = await this.capture()
    this.commit(result)
    return result
  }

  async diff(): Promise<SnapshotDiff> {
    const before = this.baseline
    const result = await this.capture()
    this.commit(result)
    return diffSnapshotObservations(before, result)
  }

  get lastRefs(): RefMap {
    return this.refs
  }

  /** Resolve a ref from the last snapshot to a live element, routed to its frame's session. */
  async resolveRef(ref: string): Promise<ResolvedElement> {
    const entry = this.refs.get(ref)
    if (!entry) {
      throw new Error(`Unknown ref ${ref}; take a new snapshot.`)
    }
    await this.pages.getSession(this.pageId)
    const { session, axParams } = this.frames.resolveFrameTarget(
      this.pageId,
      entry.frameId,
    )
    return resolveRefEntry(session, entry, axParams)
  }

  /*
   * Fewer round trips per snapshot: each one costs about a second on the phone link. The frame-tree
   * read goes out first, so it still comes before the tree it guards, and the
   * main frame's accessibility tree and cursor hits go out with it. A frame's
   * child iframes are fetched together, but rendered one at a time in the old
   * order, so refs are numbered exactly as before.
   */
  private async capture(): Promise<CaptureResult> {
    const pageSession = await this.pages.getSession(this.pageId)
    for (let attempt = 0; attempt < MAX_STABLE_CAPTURE_ATTEMPTS; attempt++) {
      const beforeRead = this.readMainFrameState(pageSession.session)
      // The "did the document change meanwhile" read goes out as soon as the page itself has
      // been read (its tree and its clickable-element scan), beside the requests that only
      // turn the scan's elements into ids. Sent after those, it was one more round trip on
      // every look at the page: about half a second on a phone over SumoLink (Tor).
      let afterPageRead: Promise<MainFrameState> | undefined
      const mainFrame = handled(
        this.fetchFrame(
          undefined,
          pageSession.session,
          beforeRead.then((state) => state.frameDocuments),
          (after) => {
            afterPageRead = after
              ? Promise.resolve(after)
              : this.readMainFrameState(pageSession.session)
          },
        ),
      )
      const before = await beforeRead
      const refs = this.refsForCapture(before)
      const frames = { stitched: false }
      const text = await this.captureFrame(
        undefined,
        refs,
        0,
        new Set(),
        pageSession.session,
        before.frameDocuments,
        mainFrame,
        frames,
      )
      // Child frames are read after the main one: with any, the check is made after them.
      const after =
        afterPageRead && !frames.stitched
          ? await afterPageRead
          : await this.readMainFrameState(pageSession.session)
      if (!knownMainFrameChanged(before, after)) {
        return { text, refs, url: after.url, scope: refScopeFrom(after) }
      }
    }
    throw new Error('Page document changed during snapshot capture; retry.')
  }

  /** Read one frame: its accessibility tree, cursor hits and stable document id. */
  private async fetchFrame(
    frameId: FrameId | undefined,
    rootSession: ProtocolApi,
    frameDocuments: Promise<Map<FrameId | undefined, DocumentId>>,
    /**
     * Called once the frame's tree and its scan have both answered (or failed),
     * with the page's state read right behind them when that came along.
     */
    onPageRead?: (after?: MainFrameState) => void,
  ): Promise<FrameData> {
    const { session, axParams } = this.frames.resolveFrameTarget(
      this.pageId,
      frameId,
    )
    const batch = remoteBatch(session)
    if (batch) {
      const read = await this.fetchFrameInOneTrip(
        batch,
        session,
        axParams,
        // The page's own session (its handles differ; its batch is one).
        batch === remoteBatch(rootSession),
      )
      if (read) {
        onPageRead?.(read.frameTree && mainFrameStateOf(read.frameTree))
        const before = await frameDocuments
        const documentId = read.frameTree
          ? sameDocumentId(
              frameId,
              before,
              collectFrameDocuments(read.frameTree),
            )
          : await this.stableDocumentIdForFrame(rootSession, frameId, before)
        return {
          session,
          nodes: read.nodes,
          cursorHits: read.cursorHits,
          documentId,
        }
      }
    }
    let scanned = (): void => {}
    const scan = new Promise<void>((resolve) => {
      scanned = resolve
    })
    const tree = fetchAxTree(session, axParams)
    const hits = findCursorHits(session, scanned).catch(() => {
      scanned()
      return new Map<number, string[]>()
    })
    if (onPageRead) {
      void Promise.all([tree.catch(() => undefined), scan]).then(() =>
        onPageRead(),
      )
    }
    const [nodes, cursorHits] = await Promise.all([tree, hits])
    const documentId = await this.stableDocumentIdForFrame(
      rootSession,
      frameId,
      await frameDocuments,
    )
    return { session, nodes, cursorHits, documentId }
  }

  /**
   * A frame's tree, its cursor hits and, on the page's own session, the frame
   * tree read right behind them, in one trip to a browser at the far end of a
   * slow link (core/batch.ts). Undefined: the far end runs no batch.
   */
  private async fetchFrameInOneTrip(
    batch: RunBatch,
    session: ProtocolApi,
    axParams: { frameId?: string },
    withFrameTree: boolean,
  ): Promise<
    | {
        nodes: FrameData['nodes']
        cursorHits: FrameData['cursorHits']
        frameTree?: FrameTreeNode
      }
    | undefined
  > {
    const steps: BatchStep[] = [
      { method: 'Accessibility.getFullAXTree', params: axParams },
      ...cursorScanSteps(1),
    ]
    if (withFrameTree) steps.push({ method: 'Page.getFrameTree' })
    const answers = await batch(steps)
    if (!answers) return undefined
    const tree = stepResult(answers[0])
    if (!tree) {
      throw new Error(
        `CDP error: ${answers[0]?.error?.message ?? 'the page gave no accessibility tree'}`,
      )
    }
    return {
      nodes: (tree.nodes as FrameData['nodes'] | undefined) ?? [],
      cursorHits: cursorHitsFromSteps(session, answers, 1),
      frameTree: stepResult(answers[4])?.frameTree as FrameTreeNode | undefined,
    }
  }

  /** Render a frame, then splice each child iframe's rendered tree under its `- iframe` line. */
  private async captureFrame(
    frameId: FrameId | undefined,
    refs: RefMap,
    baseDepth: number,
    visited: Set<FrameId>,
    rootSession: ProtocolApi,
    frameDocuments: Map<FrameId | undefined, DocumentId>,
    fetched?: Promise<FrameData>,
    /** Set when this frame has child frames to read after it. */
    frames?: { stitched: boolean },
  ): Promise<string> {
    if (frameId !== undefined) {
      if (visited.has(frameId)) return ''
      visited.add(frameId)
    }

    const { session, nodes, cursorHits, documentId } = await (fetched ??
      this.fetchFrame(frameId, rootSession, Promise.resolve(frameDocuments)))
    const { text, iframes } = renderSnapshot(nodes, {
      refs,
      frameId,
      documentId,
      baseDepth,
      cursorHits,
      onLink: (link) => this.links?.note(link),
    })
    if (iframes.length === 0 || baseDepth >= MAX_FRAME_DEPTH) return text
    if (frames) frames.stitched = true

    // Splice bottom-up so earlier line indices stay valid as we insert.
    const stitches = [...iframes].reverse()
    const childIds = await Promise.all(
      stitches.map((stitch) =>
        resolveChildFrameId(session, stitch.backendNodeId),
      ),
    )
    const prefetching = new Set<FrameId>()
    const prefetched = childIds.map((childFrameId) => {
      if (
        !childFrameId ||
        visited.has(childFrameId) ||
        prefetching.has(childFrameId)
      ) {
        return undefined
      }
      prefetching.add(childFrameId)
      return handled(
        this.fetchFrame(
          childFrameId,
          rootSession,
          Promise.resolve(frameDocuments),
        ),
      )
    })

    const lines = text.split('\n')
    for (const [index, stitch] of stitches.entries()) {
      const childFrameId = childIds[index]
      if (!childFrameId) continue
      const childText = await this.captureFrame(
        childFrameId,
        refs,
        stitch.depth + 1,
        visited,
        rootSession,
        frameDocuments,
        prefetched[index],
      ).catch(() => '')
      if (childText) lines.splice(stitch.lineIndex + 1, 0, childText)
    }
    return lines.join('\n')
  }

  private commit(result: CaptureResult): void {
    this.baseline = { text: result.text, url: result.url }
    this.refs = result.refs
    this.refScope = result.scope
  }

  private refsForCapture(state: MainFrameState): RefMap {
    if (shouldResetRefs(this.refScope, state)) return new RefMap()
    return this.refs.forkForSnapshot()
  }

  private async readMainFrameState(
    session: ProtocolApi,
  ): Promise<MainFrameState> {
    try {
      const result = await session.Page.getFrameTree()
      return mainFrameStateOf(result.frameTree as FrameTreeNode)
    } catch {
      return {
        url: await this.readRegistryUrl(),
        frameDocuments: new Map(),
      }
    }
  }

  /** Reads the tab registry URL after frame-tree lookup has already failed. */
  private async readRegistryUrl(): Promise<string> {
    try {
      return (await this.pages.refresh(this.pageId))?.url ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }

  private async stableDocumentIdForFrame(
    rootSession: ProtocolApi,
    frameId: FrameId | undefined,
    frameDocuments: Map<FrameId | undefined, DocumentId>,
  ): Promise<DocumentId | undefined> {
    const beforeDocumentId = frameDocuments.get(frameId)
    if (frameId === undefined || beforeDocumentId === undefined) {
      return beforeDocumentId
    }

    const latest = await this.readFrameDocuments(rootSession).catch(
      () => undefined,
    )
    return sameDocumentId(frameId, frameDocuments, latest)
  }

  private async readFrameDocuments(
    session: ProtocolApi,
  ): Promise<Map<FrameId | undefined, DocumentId>> {
    const result = await session.Page.getFrameTree()
    return collectFrameDocuments(result.frameTree as FrameTreeNode)
  }
}

function mainFrameStateOf(tree: FrameTreeNode): MainFrameState {
  return {
    url: frameUrl(tree.frame),
    documentId: frameDocumentId(tree.frame),
    frameDocuments: collectFrameDocuments(tree),
  }
}

/** The frame's document id when it is the same before and after a read. */
function sameDocumentId(
  frameId: FrameId | undefined,
  before: Map<FrameId | undefined, DocumentId>,
  after: Map<FrameId | undefined, DocumentId> | undefined,
): DocumentId | undefined {
  const beforeDocumentId = before.get(frameId)
  if (frameId === undefined || beforeDocumentId === undefined) {
    return beforeDocumentId
  }
  return after?.get(frameId) === beforeDocumentId ? beforeDocumentId : undefined
}

function knownUrlsDiffer(beforeUrl: string, afterUrl: string): boolean {
  return (
    beforeUrl !== 'unknown' && afterUrl !== 'unknown' && beforeUrl !== afterUrl
  )
}

function knownMainFrameChanged(
  before: MainFrameState,
  after: MainFrameState,
): boolean {
  if (knownUrlsDiffer(before.url, after.url)) return true
  return (
    before.documentId !== undefined &&
    after.documentId !== undefined &&
    before.documentId !== after.documentId
  )
}

function shouldResetRefs(
  current: RefScope | undefined,
  next: MainFrameState,
): boolean {
  if (current === undefined || next.documentId === undefined) return true
  if (current.documentId !== next.documentId) return true
  return knownUrlsDiffer(current.url, next.url)
}

function refScopeFrom(state: MainFrameState): RefScope | undefined {
  if (state.documentId === undefined) return undefined
  return { documentId: state.documentId, url: state.url }
}

function collectFrameDocuments(
  tree: FrameTreeNode,
): Map<FrameId | undefined, DocumentId> {
  const documents = new Map<FrameId | undefined, DocumentId>()

  function visit(node: FrameTreeNode, isRoot: boolean): void {
    const documentId = frameDocumentId(node.frame)
    if (documentId !== undefined) {
      documents.set(isRoot ? undefined : node.frame.id, documentId)
      documents.set(node.frame.id, documentId)
    }
    for (const child of node.childFrames ?? []) visit(child, false)
  }

  visit(tree, true)
  return documents
}

function frameDocumentId(
  frame: FrameTreeNode['frame'],
): DocumentId | undefined {
  if (frame.loaderId === undefined) return undefined
  return `${frame.id}:${frame.loaderId}`
}

function frameUrl(frame: FrameTreeNode['frame']): string {
  return frame.url ? `${frame.url}${frame.urlFragment ?? ''}` : 'unknown'
}

/** Resolve an iframe element to the frameId of its embedded document. */
async function resolveChildFrameId(
  session: ProtocolApi,
  backendNodeId: number,
): Promise<FrameId | undefined> {
  try {
    const described = await session.DOM.describeNode({
      backendNodeId,
      depth: 1,
    })
    const node = described.node as {
      contentDocument?: { frameId?: string }
      frameId?: string
    }
    return node.contentDocument?.frameId ?? node.frameId
  } catch {
    return undefined
  }
}
