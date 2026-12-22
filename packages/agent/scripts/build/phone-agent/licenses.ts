/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const MODULES = 'node_modules/'
const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.|-|$)/i

/** The folder of the npm package a bundled file belongs to; null for Sumo's own files. */
export function packageRoot(file: string): string | null {
  const at = file.replaceAll('\\', '/').lastIndexOf(MODULES)
  if (at < 0) return null
  const [first, second] = file.slice(at + MODULES.length).split(/[\\/]/)
  const name = first.startsWith('@') ? `${first}/${second}` : first
  return file.slice(0, at + MODULES.length) + name
}

/**
 * The license of every npm package among the bundle's files, as one text the phone's license page
 * shows. The same packages give the same bytes.
 */
export async function thirdPartyLicenses(
  bundledFiles: string[],
  cwd: string,
): Promise<string> {
  const roots = new Set<string>()
  for (const file of bundledFiles) {
    const root = packageRoot(file)
    if (root) roots.add(resolve(cwd, root))
  }
  const entries = new Map<string, string>()
  for (const root of roots) {
    const { name, version, license } = JSON.parse(
      await readFile(join(root, 'package.json'), 'utf8'),
    )
    const texts: string[] = []
    for (const file of (await readdir(root)).sort()) {
      if (LICENSE_FILE.test(file)) {
        texts.push((await readFile(join(root, file), 'utf8')).trim())
      }
    }
    const says = typeof license === 'string' ? license : 'see below'
    entries.set(
      `${name} ${version}`,
      `==== ${name} ${version} (${says}) ====\n\n${texts.join('\n\n') || `License: ${says}`}\n`,
    )
  }
  return [...entries.keys()]
    .sort()
    .map((key) => entries.get(key))
    .join('\n')
}
