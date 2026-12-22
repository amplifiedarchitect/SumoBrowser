/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo N2: a file of the PC's folder opens on the phone it was opened for, and
 * nothing outside that folder ever does.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  byteRange,
  createPhoneFilesRoutes,
} from '../../src/api/routes/phone-files'
import { PhoneFiles } from '../../src/lib/phone-files'
import { writePhoneFolder } from '../../src/lib/phone-folder'

let dir: string
let folder: string
let files: PhoneFiles
let settings: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sumo-n2-'))
  folder = join(dir, 'made here')
  await mkdir(join(folder, 'game', 'img'), { recursive: true })
  await mkdir(join(folder, '.git'))
  await writeFile(
    join(folder, 'game', 'index.html'),
    '<script src="a b.js"></script>',
  )
  await writeFile(join(folder, 'game', 'a b.js'), 'let x = 1')
  await writeFile(join(folder, '.env'), 'SECRET=1')
  await writeFile(join(folder, '.git', 'config'), 'x')
  await writeFile(join(dir, 'outside.txt'), 'no')
  settings = join(dir, 'phone-folder.json')
  files = new PhoneFiles(join(dir, 'phone-files.json'), settings)
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const tokenOf = (url: string) => new URL(url).hostname.split('.')[0]

function get(
  token: string,
  path: string,
  headers: Record<string, string> = {},
) {
  return createPhoneFilesRoutes(() => files).request(
    `/${token}/${path}`,
    {
      headers: {
        host: '127.0.0.1:9200',
        'x-sumo-phone-cdp': '9000',
        'x-sumo-phone-device': 'phone1',
        ...headers,
      },
    },
    { server: { requestIP: () => ({ address: '127.0.0.1' }) } },
  )
}

describe('N2: the folder on the phone', () => {
  it('gives one lasting address per phone and folder', async () => {
    const one = await files.url(
      'phone1',
      47830,
      folder,
      join(folder, 'game', 'a b.js'),
    )
    expect(one).toMatch(
      /^http:\/\/[0-9a-f]{32}\.localhost:47830\/game\/a%20b\.js$/,
    )
    const again = await files.url(
      'phone1',
      47830,
      folder,
      join(folder, 'game', 'index.html'),
    )
    expect(tokenOf(again)).toBe(tokenOf(one))
    const other = await files.url(
      'phone2',
      47830,
      folder,
      join(folder, 'game', 'index.html'),
    )
    expect(tokenOf(other)).not.toBe(tokenOf(one))
  })

  it('serves a page and its parts, a folder as its index.html', async () => {
    const token = tokenOf(
      await files.url('phone1', 1, folder, join(folder, 'game', 'index.html')),
    )
    const page = await get(token, 'game/')
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    const js = await get(token, 'game/a%20b.js')
    expect(await js.text()).toBe('let x = 1')
    expect(js.headers.get('content-type')).toContain('javascript')
    const part = await get(token, 'game/a%20b.js', { range: 'bytes=4-4' })
    expect(part.status).toBe(206)
    expect(await part.text()).toBe('x')
  })

  it('refuses another phone, a wrong token, hidden files and anything outside', async () => {
    const token = tokenOf(
      await files.url('phone1', 1, folder, join(folder, 'game', 'index.html')),
    )
    await symlink(join(dir, 'outside.txt'), join(folder, 'link.txt'))
    expect(
      (await get(token, 'game/index.html', { 'x-sumo-phone-device': 'phone2' }))
        .status,
    ).toBe(404)
    expect((await get('0'.repeat(32), 'game/index.html')).status).toBe(404)
    for (const p of [
      '.env',
      '.git/config',
      '%2e%2e/outside.txt',
      '..%2foutside.txt',
      '..%5coutside.txt',
      'link.txt',
      'none.html',
      '%zz',
    ]) {
      expect([p, (await get(token, p)).status]).toEqual([p, 404])
    }
  })

  it('closes when the person at the PC turns the folder off', async () => {
    await writePhoneFolder({ enabled: true, path: folder }, settings)
    const token = tokenOf(
      await files.url('phone1', 1, folder, join(folder, 'game', 'index.html')),
    )
    expect((await get(token, 'game/index.html')).status).toBe(200)
    await writePhoneFolder({ enabled: false, path: folder }, settings)
    expect((await get(token, 'game/index.html')).status).toBe(404)
  })

  it('reads byte ranges', () => {
    expect(byteRange(undefined, 10)).toBeNull()
    expect(byteRange('bytes=0-', 10)).toEqual({ start: 0, end: 9 })
    expect(byteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 })
    expect(byteRange('bytes=2-99', 10)).toEqual({ start: 2, end: 9 })
    expect(byteRange('bytes=10-', 10)).toBe('bad')
  })
})
