/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageRoot, thirdPartyLicenses } from './licenses'

async function pkg(
  dir: string,
  json: Record<string, unknown>,
  license?: string,
): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify(json))
  if (license) await writeFile(join(dir, 'LICENSE.md'), license)
}

describe('the phone agent bundle licenses', () => {
  it('finds the package a bundled file belongs to', () => {
    expect(packageRoot('apps/server/src/main.ts')).toBeNull()
    expect(packageRoot('node_modules/hono/dist/index.js')).toBe(
      'node_modules/hono',
    )
    expect(
      packageRoot('../node_modules/.bun/@ai+x@1/node_modules/@ai/x/a/b.js'),
    ).toBe('../node_modules/.bun/@ai+x@1/node_modules/@ai/x')
  })

  it('lists each package once, by name, with its license text', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'licenses-'))
    await pkg(
      join(cwd, 'node_modules/zeta'),
      { name: 'zeta', version: '2.0.0', license: 'MIT' },
      'Zeta may be used freely.',
    )
    await pkg(join(cwd, 'node_modules/@a/alpha'), {
      name: '@a/alpha',
      version: '1.0.0',
      license: 'ISC',
    })
    const text = await thirdPartyLicenses(
      [
        'src/own.ts',
        'node_modules/zeta/index.js',
        'node_modules/zeta/lib/more.js',
        'node_modules/@a/alpha/index.js',
      ],
      cwd,
    )
    expect(text).toBe(
      '==== @a/alpha 1.0.0 (ISC) ====\n\nLicense: ISC\n\n' +
        '==== zeta 2.0.0 (MIT) ====\n\nZeta may be used freely.\n',
    )
  })
})
