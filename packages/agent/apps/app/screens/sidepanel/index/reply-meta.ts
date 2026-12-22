import type { UIMessage } from 'ai'

/**
 * Sumo: what the agent server puts on each reply's metadata
 * (apps/server message-metadata.ts): the step round from round 2 on, and the
 * context in use at the reply's last step.
 */
export interface StepMeta {
  startedAt?: number
  ms?: number
  modelMs?: number
  inputTokens?: number
  outputTokens?: number
}

export interface ToolMeta {
  step?: number
  at?: number
  ms?: number
}

export interface ReplyMeta {
  contextTokens?: number
  round?: { round: number; of: number }
  /** Nerd mode: the run, each step (by number) and each tool call (by id). */
  run?: {
    startedAt?: number
    finishedAt?: number
    steps?: number
    inputTokens?: number
    outputTokens?: number
  }
  steps?: Record<string, StepMeta>
  tools?: Record<string, ToolMeta>
}

export function replyMeta(message: UIMessage): ReplyMeta {
  const meta = message.metadata
  return meta && typeof meta === 'object' ? (meta as ReplyMeta) : {}
}

/** "Context 41,230 / 262,144 tokens (16%)", or without the window if unknown. */
export function liveContextText(
  tokens: number | undefined,
  contextWindow: number | undefined,
): string | null {
  if (!tokens || tokens <= 0) return null
  const used = tokens.toLocaleString('en-US')
  if (!contextWindow || contextWindow <= 0) return `Context ${used} tokens`
  const percent = Math.round((tokens / contextWindow) * 100)
  return `Context ${used} / ${contextWindow.toLocaleString('en-US')} tokens (${percent}%)`
}

/** "Round 2 of 5" once a task has gone past its first round of steps. */
export function roundText(meta: ReplyMeta): string | null {
  const round = meta.round
  return round && round.round > 1 ? `Round ${round.round} of ${round.of}` : null
}

/** "850 ms", "1.9 s", "3m 12s". */
export function durationText(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

function tokensText(input?: number, output?: number): string | null {
  if (input === undefined && output === undefined) return null
  const n = (v?: number) => (v ?? 0).toLocaleString('en-US')
  return `${n(input)} in / ${n(output)} out tokens`
}

/** Nerd mode, beside Copy: "3m 12s · 61 steps · 112,322 in / 1,978 out tokens". */
export function runText(meta: ReplyMeta): string | null {
  const run = meta.run
  if (run?.startedAt === undefined || run.finishedAt === undefined) return null
  const steps = run.steps ?? 0
  return [
    durationText(run.finishedAt - run.startedAt),
    `${steps} ${steps === 1 ? 'step' : 'steps'}`,
    tokensText(run.inputTokens, run.outputTokens),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Nerd mode, in a tool call: "Step 12 · model 1.9 s · 1,423 in / 50 out tokens". */
export function stepText(step: number, meta: StepMeta | undefined): string {
  return [
    `Step ${step}`,
    meta?.modelMs === undefined ? null : `model ${durationText(meta.modelMs)}`,
    tokensText(meta?.inputTokens, meta?.outputTokens),
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Nerd mode, while a reply runs: what the agent is on now. "Step 14 · running
 * act, 2.1 s" or "Step 14 · waiting for the model, 3.2 s".
 */
export function liveStepText(
  meta: ReplyMeta,
  toolNames: Record<string, string>,
  now: number,
): string | null {
  const numbers = Object.keys(meta.steps ?? {}).map(Number)
  if (numbers.length === 0) return null
  const step = Math.max(...numbers)
  const current = meta.steps?.[step]
  if (current?.startedAt === undefined || current.ms !== undefined) return null
  const running = Object.entries(meta.tools ?? {}).find(
    ([, tool]) =>
      tool.step === step && tool.ms === undefined && tool.at !== undefined,
  )
  if (running) {
    const [id, tool] = running
    const name = toolNames[id] ?? 'a tool'
    return `Step ${step} · running ${name}, ${durationText(now - (tool.at ?? now))}`
  }
  return `Step ${step} · waiting for the model, ${durationText(now - current.startedAt)}`
}
