/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: what each assistant reply carries for the chat besides its parts:
 * the step round it is in ("Round 2 of 5"), how many tokens of context the
 * conversation used at its last step (the live context line), and for Nerd
 * mode when the run, each step and each tool call started and how long they
 * took, with each step's tokens. Saved with the message, so a reloaded chat
 * shows them too. The chat merges each update into what it has (by key).
 */

export interface StepMeta {
  startedAt?: number
  /** The whole step: the model's answer and the tools it called. */
  ms?: number
  /** The model's part of the step: until its last tool call (or the end). */
  modelMs?: number
  inputTokens?: number
  outputTokens?: number
}

export interface ToolMeta {
  step?: number
  /** When the model's call reached the server (ms since epoch). */
  at?: number
  ms?: number
}

export interface SumoMessageMetadata {
  /** Set from round 2 on (step-rounds.ts). */
  round?: { round: number; of: number }
  /** Prompt + output tokens of the reply's last step: the context in use. */
  contextTokens?: number
  run?: {
    startedAt?: number
    finishedAt?: number
    steps?: number
    inputTokens?: number
    outputTokens?: number
  }
  /** By step number (from 1). */
  steps?: Record<string, StepMeta>
  /** By tool call id. */
  tools?: Record<string, ToolMeta>
}

interface Usage {
  inputTokens?: number | undefined
  outputTokens?: number | undefined
}

interface StreamPart {
  type: string
  toolCallId?: string
  usage?: Usage
  totalUsage?: Usage
}

type StepRound = { round: number; maxRounds: number } | undefined

function tokens(usage: Usage | undefined): Usage {
  return {
    ...(usage?.inputTokens === undefined
      ? {}
      : { inputTokens: usage.inputTokens }),
    ...(usage?.outputTokens === undefined
      ? {}
      : { outputTokens: usage.outputTokens }),
  }
}

/**
 * One reply's metadata, part by part (createAgentUIStream's messageMetadata).
 * `now` is a parameter for tests.
 */
export function createReplyMetadata(
  stepRound: () => StepRound,
  now: () => number = Date.now,
): (part: StreamPart) => SumoMessageMetadata | undefined {
  let step = 0
  let stepStartedAt = 0
  let lastCallAt: number | undefined
  const toolStartedAt = new Map<string, number>()

  const startStep = (t: number): SumoMessageMetadata => {
    step++
    stepStartedAt = t
    lastCallAt = undefined
    const round = stepRound()
    return {
      steps: { [step]: { startedAt: t } },
      ...(round && round.round > 1
        ? { round: { round: round.round, of: round.maxRounds } }
        : {}),
    }
  }

  const finishStep = (t: number, usage: Usage | undefined) => {
    const used = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0)
    return {
      steps: {
        [step]: {
          ms: t - stepStartedAt,
          modelMs: (lastCallAt ?? t) - stepStartedAt,
          ...tokens(usage),
        },
      },
      ...(used > 0 ? { contextTokens: used } : {}),
    }
  }

  return (part) => {
    const t = now()
    const id = part.toolCallId
    switch (part.type) {
      case 'start':
        return { run: { startedAt: t } }
      case 'start-step':
        return startStep(t)
      case 'tool-call':
        if (!id) return undefined
        lastCallAt = t
        toolStartedAt.set(id, t)
        return { tools: { [id]: { step, at: t } } }
      case 'tool-result':
      case 'tool-error': {
        const started = id ? toolStartedAt.get(id) : undefined
        if (!id || started === undefined) return undefined
        return { tools: { [id]: { ms: t - started } } }
      }
      case 'finish-step':
        return finishStep(t, part.usage)
      case 'finish':
        return {
          run: { finishedAt: t, steps: step, ...tokens(part.totalUsage) },
        }
      default:
        return undefined
    }
  }
}
