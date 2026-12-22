/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: phone chats work in the folder the person at the PC set,
 * off by default; a phone can never set it.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPhoneFolderRoutes } from '../../../src/api/routes/phone-folder'
import { PHONE_CDP_HEADER } from '../../../src/api/services/phone-link'
import { phoneWorkingDir, readPhoneFolder } from '../../../src/lib/phone-folder'

let dir: string
let file: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sumo-d2-'))
  file = join(dir, 'phone-folder.json')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

function put(body: unknown, headers: Record<string, string> = {}) {
  return createPhoneFolderRoutes(() => file).request('/', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

describe('D2: folder for phone chats', () => {
  it('is off by default: a phone chat gets no folder', async () => {
    expect(await readPhoneFolder(file)).toEqual({ enabled: false, path: null })
    expect(await phoneWorkingDir(undefined, file)).toBeUndefined()
  })

  it('once set on the PC, phone chats work in it; a thread folder still wins', async () => {
    const work = join(dir, 'work')
    await mkdir(work)
    const res = await put({ enabled: true, path: work })
    expect(res.status).toBe(200)
    expect(await phoneWorkingDir(undefined, file)).toBe(work)
    expect(await phoneWorkingDir('C:\\thread', file)).toBe('C:\\thread')
  })

  it('turned off keeps the folder but gives none', async () => {
    const work = join(dir, 'work')
    await mkdir(work)
    await put({ enabled: true, path: work })
    await put({ enabled: false, path: work })
    expect(await readPhoneFolder(file)).toEqual({ enabled: false, path: work })
    expect(await phoneWorkingDir(undefined, file)).toBeUndefined()
  })

  it('refuses a path that is not a folder, and on without a folder', async () => {
    expect((await put({ enabled: true, path: join(dir, 'nope') })).status).toBe(
      400,
    )
    expect((await put({ enabled: true, path: null })).status).toBe(400)
    expect((await put({ enabled: true, path: 'relative/dir' })).status).toBe(
      400,
    )
  })

  it('refuses a paired phone, reading or setting', async () => {
    const phone = { [PHONE_CDP_HEADER]: '9333' }
    expect((await put({ enabled: true, path: dir }, phone)).status).toBe(403)
    const read = await createPhoneFolderRoutes(() => file).request('/', {
      headers: phone,
    })
    expect(read.status).toBe(403)
    expect(await readPhoneFolder(file)).toEqual({ enabled: false, path: null })
  })
})
