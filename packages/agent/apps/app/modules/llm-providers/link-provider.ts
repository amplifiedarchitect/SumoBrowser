/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * SumoLink as a provider: each computer that this one is linked to has a row
 * in the provider list, which runs on that computer's assistant. The row comes
 * with the link, has its name and goes with it.
 */
import type { LlmProviderConfig } from '@/lib/llm-providers/types'
import {
  getLinkControl,
  type LinkedComputer,
  type LinkLinked,
  linkControl,
  linkedComputers,
  linkedName,
} from '@/lib/sumo/link'
import {
  deleteProvider,
  fetchDefaultProviderId,
  listProviders,
  putDefaultProvider,
  putProvider,
} from './llm-providers.api'

/** The first computer's row. */
export const LINK_PROVIDER_ID = 'sumo-link'

/** One link, one row: every surface that writes it writes the same one. */
export function linkProviderId(computer: number): string {
  return computer ? `${LINK_PROVIDER_ID}-${computer}` : LINK_PROVIDER_ID
}

/** The row's model while the other computer has named none. */
export const LINK_MODEL_UNKNOWN = 'assistant'

export interface LinkAssistant {
  /**
   * ready: it answers; none: no provider is set up there; closed: Sumo is not
   * open there; old: its Sumo is too old to share the assistant; unreachable:
   * no answer.
   */
  state: 'ready' | 'none' | 'closed' | 'old' | 'unreachable'
  model?: string
  contextWindow?: number
  supportsImages?: boolean
}

const READ_TIMEOUT_MS = 30_000

/** Asks the other computer what its assistant runs on. */
export async function readLinkAssistant(
  aiUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<LinkAssistant> {
  let res: Response
  try {
    res = await fetcher(`${aiUrl}/config`, {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
  } catch {
    return { state: 'unreachable' }
  }
  // An older Sumo there answers 503 (no model ticked) or as its model server does.
  if (res.status === 502 || res.status === 504) return { state: 'unreachable' }
  const answer = (await res.json().catch(() => null)) as LinkAssistant | null
  const state = answer?.state
  if (!res.ok || (state !== 'ready' && state !== 'none' && state !== 'closed'))
    return { state: 'old' }
  return { ...answer, state }
}

/** An address SumoLink gives the other computer's model on this one. */
export function isLinkModelUrl(url: string | undefined): boolean {
  return /^http:\/\/127\.0\.0\.1:\d+\/link\/[^/]+\/ai\/v1$/.test(url ?? '')
}

/** The row as it should be now, or null when it already is. */
export function linkProviderRow(
  current: LlmProviderConfig | undefined,
  computer: Pick<LinkedComputer, 'id' | 'name' | 'ai_url'>,
  assistant: LinkAssistant | null,
  now = Date.now(),
): LlmProviderConfig | null {
  const next: LlmProviderConfig = {
    id: linkProviderId(computer.id),
    type: 'sumo-link',
    name: linkedName(computer),
    baseUrl: computer.ai_url,
    modelId: assistant?.model || current?.modelId || LINK_MODEL_UNKNOWN,
    contextWindow: assistant?.contextWindow || current?.contextWindow || 128000,
    supportsImages:
      assistant?.supportsImages ?? current?.supportsImages ?? true,
    temperature: current?.temperature ?? 0.2,
    createdAt: current?.createdAt ?? now,
    updatedAt: now,
  }
  const same =
    current?.type === next.type &&
    current.name === next.name &&
    current.baseUrl === next.baseUrl &&
    current.modelId === next.modelId &&
    current.contextWindow === next.contextWindow &&
    current.supportsImages === next.supportsImages
  return same ? null : next
}

interface Deps {
  linked: () => Promise<LinkLinked | null>
  read: (aiUrl: string) => Promise<LinkAssistant>
  list: () => Promise<LlmProviderConfig[]>
  put: (row: LlmProviderConfig) => Promise<void>
  remove: (id: string) => Promise<void>
  getDefault: () => Promise<string | null>
  setDefault: (id: string) => Promise<void>
}

const defaultDeps: Deps = {
  linked: async () =>
    (await getLinkControl()) ? linkControl<LinkLinked>('linked') : null,
  read: readLinkAssistant,
  list: listProviders,
  put: putProvider,
  remove: deleteProvider,
  getDefault: fetchDefaultProviderId,
  setDefault: putDefaultProvider,
}

/**
 * Writes one computer's row if it changed. The computer is asked only with
 * |ask| or when the row lacks a model; its answer is returned, and whether it
 * has a row now.
 */
async function syncRow(
  computer: LinkedComputer & { ai_url: string },
  row: LlmProviderConfig | undefined,
  ask: boolean,
  deps: Deps,
): Promise<{ assistant: LinkAssistant | null; hasRow: boolean }> {
  let assistant: LinkAssistant | null = null
  if (ask || !row || row.modelId === LINK_MODEL_UNKNOWN)
    assistant =
      computer.state === 'connected'
        ? await deps.read(computer.ai_url)
        : { state: 'unreachable' }
  const answered =
    assistant !== null &&
    assistant.state !== 'old' &&
    assistant.state !== 'unreachable'
  if (!row && !answered) return { assistant, hasRow: false }
  const next = linkProviderRow(row, computer, answered ? assistant : null)
  if (next) await deps.put(next)
  return { assistant, hasRow: true }
}

/**
 * Keeps the rows in step with the links: each added once its computer answers
 * (the first link's is made the default), its name, address and model
 * followed, removed after Unlink. |ask| is the number of a computer to ask
 * now; its answer is returned (null: not linked, or not asked).
 */
export async function syncLinkProvider(
  { ask }: { ask?: number } = {},
  deps: Deps = defaultDeps,
): Promise<LinkAssistant | null> {
  const linked = await deps.linked()
  if (!linked) return null // SumoLink is off or starting: nothing is known
  const rows = await deps.list()
  const computers = linkedComputers(linked)
  const ids = computers.map((computer) => linkProviderId(computer.id))
  // Rows that earlier versions added for the first link.
  const earlier = rows.filter(
    (p) => p.type === 'openai-compatible' && isLinkModelUrl(p.baseUrl),
  )
  const gone = rows.filter(
    (row) => row.type === 'sumo-link' && !ids.includes(row.id),
  )
  for (const p of computers.length ? gone : [...gone, ...earlier])
    await deps.remove(p.id)

  let answer: LinkAssistant | null = null
  let isFirst = !rows.some((row) => ids.includes(row.id))
  for (const computer of computers) {
    const { id, ai_url } = computer
    if (!ai_url) continue
    const row = rows.find((p) => p.id === linkProviderId(id))
    const now = await syncRow({ ...computer, ai_url }, row, id === ask, deps)
    if (id === ask) answer = now.assistant
    if (!now.hasRow) continue
    if (isFirst) {
      const selected = earlier.length > 0 ? await deps.getDefault() : null
      // Someone who chose another provider over the earlier row keeps it.
      if (!earlier.length || earlier.some((p) => p.id === selected))
        await deps.setDefault(linkProviderId(id))
      isFirst = false
    }
    for (const p of earlier.splice(0)) await deps.remove(p.id)
  }
  return answer
}
