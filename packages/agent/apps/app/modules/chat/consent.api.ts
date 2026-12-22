/**
 * Sumo: steps of the assistant that wait for the user's approval (the server's
 * consent/policy.ts). The panel lists them while a run is going and sends the
 * user's answer; only the Sumo app may answer.
 */
import { resolveAgentServerUrl } from '@/modules/sumo/agent-server-url.helpers'

export type ConsentChoice = 'once' | 'task' | 'deny'

/**
 * Steps from another app's agent driving Sumo over MCP wait under this id
 * (the server's OUTSIDE_AGENTS_ID); the chat panel always shows them.
 */
export const OUTSIDE_AGENTS_ID = '00000000-0000-4000-8000-000000000000'

export interface PendingConsent {
  id: string
  conversationId: string
  ask: {
    kind: string
    title: string
    detail: string
    site?: string
    /** handoff: the tab the user is asked to take over. */
    tabId?: number
  }
  /** The card may offer "Allow for this task". */
  taskWide: boolean
  createdAt: number
}

function consentUrl(base: string, conversationId: string): string {
  return `${base}/chat/${encodeURIComponent(conversationId)}/consent`
}

export async function fetchPendingConsent(
  conversationId: string,
  baseUrl?: string,
): Promise<PendingConsent[]> {
  const base = baseUrl ?? (await resolveAgentServerUrl())
  const response = await fetch(consentUrl(base, conversationId), {
    cache: 'no-store',
  })
  if (!response.ok) return []
  const body = (await response.json()) as { pending?: PendingConsent[] }
  return Array.isArray(body.pending) ? body.pending : []
}

export async function answerConsent(
  conversationId: string,
  id: string,
  choice: ConsentChoice,
  baseUrl?: string,
): Promise<boolean> {
  const base = baseUrl ?? (await resolveAgentServerUrl())
  const response = await fetch(
    `${consentUrl(base, conversationId)}/${encodeURIComponent(id)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ choice }),
    },
  )
  return response.ok
}

/**
 * The Manual / Auto / Social media switch flipped: tells the server for the open
 * conversation, so a run going now takes it from its next step. Its next
 * message carries the mode anyway, so a failure here is not fatal.
 */
export async function setConsentMode(
  conversationId: string,
  mode: 'manual' | 'auto' | 'social',
  baseUrl?: string,
): Promise<boolean> {
  const base = baseUrl ?? (await resolveAgentServerUrl())
  const response = await fetch(
    `${base}/chat/${encodeURIComponent(conversationId)}/consent-mode`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    },
  )
  return response.ok
}

/** The task-wide button's words: what the OK covers for the rest of the task. */
export function taskButtonLabel(pending: PendingConsent): string {
  const site = pending.ask.site
  if (!site) return 'Allow for this task'
  return pending.ask.kind === 'open'
    ? `Allow ${site} for this task`
    : `Allow on ${site} for this task`
}
