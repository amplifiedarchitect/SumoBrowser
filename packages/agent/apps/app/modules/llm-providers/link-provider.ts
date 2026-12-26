/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * SumoLink as a provider: while this computer is linked to another one, one
 * row in the provider list runs on that computer's assistant. The row comes
 * with the link and goes with it.
 */
import type { LlmProviderConfig } from '@/lib/llm-providers/types'
import { getLinkControl, type LinkLinked, linkControl } from '@/lib/sumo/link'
import {
  deleteProvider,
  fetchDefaultProviderId,
  listProviders,
  putDefaultProvider,
  putProvider,
} from './llm-providers.api'

/** One link, one row: every surface that writes it writes the same one. */
export const LINK_PROVIDER_ID = 'sumo-link'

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
  aiUrl: string,
  assistant: LinkAssistant | null,
  now = Date.now(),
): LlmProviderConfig | null {
  const next: LlmProviderConfig = {
    id: LINK_PROVIDER_ID,
    type: 'sumo-link',
    name: current?.name ?? 'SumoLink',
    baseUrl: aiUrl,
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
 * Keeps the row in step with the link: added and made the default once the
 * other computer answers, its address and model followed, removed after
 * Unlink. The other computer is asked only when the row needs it, or with
 * |ask|; the answer is returned (null: not linked, or not asked).
 */
export async function syncLinkProvider(
  { ask = false }: { ask?: boolean } = {},
  deps: Deps = defaultDeps,
): Promise<LinkAssistant | null> {
  const linked = await deps.linked()
  if (!linked) return null // SumoLink is off or starting: nothing is known
  const rows = await deps.list()
  const row = rows.find((p) => p.id === LINK_PROVIDER_ID)
  // Rows that earlier versions added for the same link.
  const earlier = rows.filter(
    (p) => p.type === 'openai-compatible' && isLinkModelUrl(p.baseUrl),
  )
  if (!linked.linked) {
    for (const p of row ? [row, ...earlier] : earlier) await deps.remove(p.id)
    return null
  }
  if (!linked.ai_url) return null

  const unknown = !row || row.modelId === LINK_MODEL_UNKNOWN
  const assistant = ask || unknown ? await deps.read(linked.ai_url) : null
  const answered =
    assistant !== null &&
    assistant.state !== 'old' &&
    assistant.state !== 'unreachable'
  if (!row && !answered) return assistant

  const next = linkProviderRow(row, linked.ai_url, answered ? assistant : null)
  if (next) await deps.put(next)
  if (!row) {
    const selected = earlier.length > 0 ? await deps.getDefault() : null
    // Someone who chose another provider over the earlier row keeps it.
    if (!earlier.length || earlier.some((p) => p.id === selected))
      await deps.setDefault(LINK_PROVIDER_ID)
  }
  for (const p of earlier) await deps.remove(p.id)
  return assistant
}
