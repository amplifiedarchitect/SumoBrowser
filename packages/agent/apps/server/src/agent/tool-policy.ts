/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: one gate on every tool of a chat session, read at each step and each
 * call, so the user's switch (Social media mode, consent/social.ts) holds even
 * when it changes during a run. The model is offered only the allowed tools,
 * and a call to any other one is refused before it runs.
 */

import type { ToolSet } from 'ai'

export interface ToolPolicy {
  /** The tool is offered to the model at this step. */
  offered(name: string): boolean
  /** Why this call may not run now; undefined = it runs. */
  refusal(name: string, input: unknown): string | undefined
}

/**
 * A refusal as a tool result, never a thrown error: the stream would show a
 * thrown one as a generic error. `content` + `isError` is what MCP tools and
 * the model read; `text` + `isError` is what the filesystem tools' output reads.
 */
export function refusedResult(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true, text }
}

/** Wraps every tool's execute with the policy's refusal. */
export function gateTools<T extends ToolSet>(
  tools: T,
  policy: ToolPolicy | undefined,
): T {
  if (!policy) return tools
  const gated: ToolSet = {}
  for (const [name, original] of Object.entries(tools)) {
    const execute = original.execute
    gated[name] = execute
      ? {
          ...original,
          execute: (async (input: unknown, options: unknown) => {
            const refusal = policy.refusal(name, input)
            if (refusal) return refusedResult(refusal)
            return (execute as (i: unknown, o: unknown) => unknown)(
              input,
              options,
            )
          }) as typeof execute,
        }
      : original
  }
  return gated as T
}

/** The tool names offered at this step, or undefined when all are. */
export function offeredTools(
  tools: ToolSet,
  policy: ToolPolicy | undefined,
): string[] | undefined {
  if (!policy) return undefined
  const names = Object.keys(tools)
  const offered = names.filter((name) => policy.offered(name))
  return offered.length === names.length ? undefined : offered
}
