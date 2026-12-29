/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The installed program is one Bun with Sumo's own code beside it as a file (program.ts). An update
 * is that code alone, packed: the installed program runs it in place of its own. Node built-ins
 * only: program.ts loads this before anything else.
 */

/** First argument that names the packed code to run instead of the program's own. */
export const CODE_FLAG = '--code='

const KEY = Symbol.for('sumo.installed-program')
type Marked = { [KEY]?: { updateCode: string | null } }

/** Called once by program.ts. The code it loads is a bundle of its own, so the mark is global. */
export function markInstalledProgram(updateCode: string | null): void {
  ;(globalThis as Marked)[KEY] = { updateCode }
}

/** The program this code runs in; null when it runs from the source. */
export function installedProgram(): string | null {
  return (globalThis as Marked)[KEY] ? process.execPath : null
}

/** The arguments that make the installed program run this same code again. */
export function sameCodeArgs(): string[] {
  const updateCode = (globalThis as Marked)[KEY]?.updateCode
  return updateCode ? [`${CODE_FLAG}${updateCode}`] : []
}
