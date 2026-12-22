/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * `@sentry/bun` for the phone's agent: Sumo builds bake an empty DSN and never send a report
 * (lib/sentry.ts), and the Bun SDK does not load in Node. Every call is a no-op. The phone build
 * puts this module in place of `@sentry/bun` (scripts/build-phone-agent.ts).
 */
type Noop = ((...args: unknown[]) => Noop) & { [key: string]: Noop }

const noop: Noop = new Proxy((() => noop) as unknown as Noop, {
  get: (_target, key) => (key === 'then' ? undefined : noop),
  apply: () => noop,
})

export const init = noop
export const captureException = noop
export const captureMessage = noop
export const setContext = noop
export const setTag = noop
export const setUser = noop
export const addBreadcrumb = noop
export const getCurrentScope = noop
export const getIsolationScope = noop
export const withScope = (fn?: (scope: unknown) => unknown) => fn?.(noop)
export const startSpan = (_options: unknown, fn?: (span: unknown) => unknown) =>
  fn?.(noop)
export const flush = async () => true
export const close = async () => true
export default noop
