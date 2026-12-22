/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a file link in a reply opens: viewable files in a tab,
 * others in the file manager, a missing one in plain words.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createOpenFileRoutes,
  leavesForNetwork,
  resolveLinkPath,
} from '../../../src/api/routes/open-file'

let dir: string
let opened: Array<{ url: string; windowId?: number }>

function app() {
  return createOpenFileRoutes({
    browser: {
      newPage: async (url, opts) => {
        opened.push({ url, windowId: opts?.windowId })
        return 7
      },
    },
  })
}

function post(body: unknown) {
  return app().request('/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sumo-b1-'))
  opened = []
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('B1: resolveLinkPath', () => {
  it('reads file URLs, WSL paths and relative paths', () => {
    expect(
      resolveLinkPath('file:///C:/a%20b/x.html', undefined, 'win32'),
    ).toEqual({ ok: true, path: 'C:/a b/x.html' })
    expect(resolveLinkPath('/mnt/c/work/x.pdf', undefined, 'win32')).toEqual({
      ok: true,
      path: 'C:\\work\\x.pdf',
    })
    expect(resolveLinkPath('out/game.html', 'C:\\work', 'win32')).toEqual({
      ok: true,
      path: 'C:\\work\\out\\game.html',
    })
    expect(resolveLinkPath('/home/me/x.txt', undefined, 'linux')).toEqual({
      ok: true,
      path: '/home/me/x.txt',
    })
  })

  it('refuses a network path outside the working folder', () => {
    for (const link of [
      '//evil.example/share/a.html',
      '\\\\evil.example\\share\\a.html',
      'file:////evil.example/share/a.html',
      '\\\\?\\UNC\\evil.example\\share\\a.html',
    ]) {
      for (const base of [undefined, 'C:\\work', '\\\\nas\\work']) {
        const result = resolveLinkPath(link, base, 'win32')
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error).toContain('network folder')
      }
    }
    expect(
      leavesForNetwork('///evil.example/share/a.html', 'C:\\work', 'win32'),
    ).toBe(true)
  })

  it('opens a network working folder the user chose', () => {
    const base = '\\\\nas\\work'
    expect(resolveLinkPath('out/a.html', base, 'win32')).toEqual({
      ok: true,
      path: '\\\\nas\\work\\out\\a.html',
    })
    expect(
      resolveLinkPath('\\\\nas\\work\\out\\a.html', base, 'win32').ok,
    ).toBe(true)
    expect(resolveLinkPath('\\\\nas\\other\\a.html', base, 'win32').ok).toBe(
      false,
    )
  })

  it('says why when a relative path has no folder', () => {
    const result = resolveLinkPath('game.html', undefined, 'win32')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('working folder')
  })
})

describe('B1: POST /open-file', () => {
  it('opens an HTML file in a new tab in front', async () => {
    await writeFile(join(dir, 'game.html'), '<canvas></canvas>')
    const res = await post({ path: 'game.html', base: dir, windowId: 3 })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      opened: 'tab',
      path: join(dir, 'game.html'),
    })
    expect(opened).toEqual([
      { url: `file://${join(dir, 'game.html')}`, windowId: 3 },
    ])
  })

  it('asks the panel to reveal a file a tab cannot show, and a folder', async () => {
    await writeFile(join(dir, 'build.zip'), 'zip')
    await mkdir(join(dir, 'assets'))
    const zip = await post({ path: join(dir, 'build.zip') })
    expect(await zip.json()).toEqual({
      opened: 'reveal',
      path: join(dir, 'build.zip'),
    })
    const folder = await post({ path: join(dir, 'assets') })
    expect(((await folder.json()) as { opened: string }).opened).toBe('reveal')
    expect(opened).toHaveLength(0)
  })

  it('opens a bare path written with %20 for its spaces', async () => {
    await mkdir(join(dir, 'Sumo Assistant'))
    await writeFile(join(dir, 'Sumo Assistant', 'poker.html'), '<p>')
    const res = await post({ path: `${dir}/Sumo%20Assistant/poker.html` })
    expect(res.status).toBe(200)
    expect((await res.json()).path).toBe(
      join(dir, 'Sumo Assistant', 'poker.html'),
    )
    expect(opened).toHaveLength(1)
  })

  it('answers in plain words for a missing file', async () => {
    const res = await post({ path: join(dir, 'gone.pdf') })
    expect(res.status).toBe(404)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain("can't find")
    expect(opened).toHaveLength(0)
  })
})
