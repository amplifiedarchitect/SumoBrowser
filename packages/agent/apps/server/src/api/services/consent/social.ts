/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: Social media mode, the third choice on the chat's switch. Only the user turns it on.
 *
 * It decides like Auto (auto.ts: no card, ever) and, on top, lets through only
 * what a person at the screen does: look at a screenshot, click, type and
 * press keys at a point, open an address, use tabs and windows. Everything
 * else is off: the page snapshot (it marks the page's elements), scripts
 * (run, evaluate, choosing an option by script), the screenshot's numbered
 * overlay (drawn into the page), downloads, uploads, history, commands, file
 * writes and other apps' tools. Checked on every tool call, by the agent and
 * again by the browser-tool dispatch.
 */

/** The tools a person's hands and eyes cover. */
const SOCIAL_TOOLS = new Set([
  'screenshot',
  'navigate',
  'tabs',
  'windows',
  'act',
  'view_screenshot',
  'filesystem_read',
  'suggest_schedule',
  'suggest_app_connection',
  'ask_user_to_take_over',
])

/** act kinds that are real mouse and keyboard input at a point. */
const SOCIAL_ACT_KINDS = new Set([
  'click_at',
  'type_at',
  'hover_at',
  'drag_at',
  'type',
  'press',
  // A person answers a page's alert or confirm with a click.
  'dialog_accept',
  'dialog_dismiss',
])

/** navigate actions done without a script in the page (back and forward run history.back()). */
const SOCIAL_NAVIGATE_ACTIONS = new Set(['url', 'reload'])

const HOW =
  'In Social media mode you act only like a person: take a screenshot, then click_at, type_at, hover_at or drag_at at the point you see in it, type or press keys (PageDown and PageUp scroll), navigate to an address, or use tabs.'

/** True when the tool is offered to the model in Social media mode. */
export function isSocialTool(name: string): boolean {
  return SOCIAL_TOOLS.has(name)
}

/** Why a call is off in Social media mode, or undefined when it may run. */
export function socialRefusal(
  name: string,
  input: unknown,
): string | undefined {
  if (!SOCIAL_TOOLS.has(name)) {
    return `"${name}" is off: the user chose Social media mode, where no script, background command or other tool runs. ${HOW}`
  }
  const args =
    typeof input === 'object' && input !== null
      ? (input as Record<string, unknown>)
      : {}
  if (name === 'act') {
    const kind = typeof args.kind === 'string' ? args.kind : ''
    if (!SOCIAL_ACT_KINDS.has(kind)) {
      return `act kind "${kind}" is off in Social media mode: it finds the element by script. ${HOW}`
    }
  }
  if (name === 'screenshot' && args.annotate === true) {
    return `A screenshot with numbered refs is off in Social media mode: it draws into the page. Take it without annotate. ${HOW}`
  }
  if (name === 'navigate') {
    const action = typeof args.action === 'string' ? args.action : 'url'
    if (!SOCIAL_NAVIGATE_ACTIONS.has(action)) {
      return `navigate "${action}" is off in Social media mode: it runs a script in the page. Navigate to the address instead. ${HOW}`
    }
  }
  return undefined
}

/** The line the model reads at the start of each Social media mode turn. */
export const SOCIAL_CONTEXT = `The user's switch is on Social media mode. ${HOW} Snapshots, scripts (run, evaluate), commands, files and other tools are off, and calls to them are refused.`
