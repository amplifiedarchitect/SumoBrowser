/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: Bun's fetch gives up on a response that sends
 * nothing for 300 seconds ("The operation timed out"; measured on Bun 1.3.10:
 * 300.01 s). A local model reading a long prompt sends nothing until it has
 * read it all: on the Studio PC's GTX 1070 Ti SumoServe reads ~110 tokens a
 * second, so a 33K-token turn is silent for 5 minutes. Bun cut the model
 * request while SumoServe was still working on it, and the turn ended with a
 * connection error.
 *
 * Every fetch of this server that leaves `timeout` unset gets
 * `timeout: false`. A call that needs a bound sets its own
 * (`AbortSignal.timeout(...)`, as every probe and status call here does);
 * a turn that is stuck is the run watchdog's to report (ConversationRuns),
 * never a dropped connection.
 */

type BunFetchInit = RequestInit & { timeout?: boolean }

const MARK = Symbol.for('sumo.fetch-no-idle-timeout')

export function installFetchNoIdleTimeout(): void {
  const current = globalThis.fetch as typeof fetch & { [MARK]?: true }
  if (current[MARK]) return
  const base = current
  const wrapped = (input: RequestInfo | URL, init?: BunFetchInit) =>
    base(
      input,
      init?.timeout === undefined ? { ...init, timeout: false } : init,
    )
  globalThis.fetch = Object.assign(wrapped, base, { [MARK]: true as const })
}

installFetchNoIdleTimeout()
