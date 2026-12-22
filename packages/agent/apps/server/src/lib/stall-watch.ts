/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: says when the event loop was stalled. The browser checks the server's
 * health every 30 s and kills it after three misses, mid-run and with no log
 * line. The shorter stalls before such a kill are
 * the evidence of what froze it.
 */

export interface StallWatchOptions {
  intervalMs?: number
  thresholdMs?: number
  now?: () => number
}

/** Calls onStall with the stall's length; returns the stop function. */
export function startStallWatch(
  onStall: (ms: number) => void,
  {
    intervalMs = 1_000,
    thresholdMs = 3_000,
    now = () => performance.now(),
  }: StallWatchOptions = {},
): () => void {
  let last = now()
  const timer = setInterval(() => {
    const at = now()
    const lag = at - last - intervalMs
    last = at
    if (lag >= thresholdMs) onStall(Math.round(lag))
  }, intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
