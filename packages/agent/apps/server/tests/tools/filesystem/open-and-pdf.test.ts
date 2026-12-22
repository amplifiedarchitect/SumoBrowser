/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the assistant reads the PDF the user dropped in, and
 * opens a file it made (an HTML game) in a browser tab.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPdfTextRoutes } from '../../../src/api/routes/pdf-text'
import { createOpenTool } from '../../../src/tools/filesystem/open'
import { createReadTool } from '../../../src/tools/filesystem/read'
import type { FilesystemToolResult } from '../../../src/tools/filesystem/utils'

type Exec = {
  execute(params: Record<string, unknown>): Promise<FilesystemToolResult>
}

/** A real one-page PDF with a text layer, offsets computed. */
function pdfWithText(pages: string[]): Uint8Array {
  const objects: string[] = []
  const pageIds = pages.map((_, i) => 4 + i * 2)
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  )
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  pages.forEach((text, i) => {
    const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    )
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  })
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((obj, i) => {
    offsets.push(body.length)
    body += `${i + 1} 0 obj\n${obj}\nendobj\n`
  })
  const xref = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets)
    body += `${String(off).padStart(10, '0')} 00000 n \n`
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(body)
}

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'sumo-b2-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('B2: read the PDF the user dropped in', () => {
  it('returns the text of every page, marked as outside words', async () => {
    await writeFile(
      join(dir, 'report.pdf'),
      pdfWithText(['Quarterly revenue rose', 'Second page note']),
    )
    const read = createReadTool(dir) as unknown as Exec
    const result = await read.execute({ path: 'report.pdf' })
    expect(result.isError).toBeFalsy()
    expect(result.text).toContain('--- Page 1 of 2 ---')
    expect(result.text).toContain('Quarterly revenue rose')
    expect(result.text).toContain('--- Page 2 of 2 ---')
    expect(result.text).toContain('Second page note')
    expect(result.text).toContain('report.pdf')
    expect(result.text).toMatch(/untrusted/i)
  })

  it('says so when a PDF has no text layer', async () => {
    await writeFile(join(dir, 'scan.pdf'), pdfWithText(['']))
    const read = createReadTool(dir) as unknown as Exec
    const result = await read.execute({ path: 'scan.pdf' })
    expect(result.text).toContain('no text layer')
  })
})

describe('B2: open a file the assistant made in a tab', () => {
  it('opens a file inside the working folder', async () => {
    await writeFile(join(dir, 'game.html'), '<canvas></canvas>')
    const opened: string[] = []
    const open = createOpenTool(dir, async (path) => {
      opened.push(path)
      return `Opened ${path}`
    }) as unknown as Exec
    const result = await open.execute({ path: 'game.html' })
    expect(result.isError).toBeFalsy()
    expect(opened).toHaveLength(1)
    expect(opened[0]).toEndWith('game.html')
  })

  it('refuses a path outside the working folder and a folder', async () => {
    await mkdir(join(dir, 'sub'))
    const open = createOpenTool(dir, async () => 'opened') as unknown as Exec
    const outside = await open.execute({ path: '../../etc/hosts' })
    expect(outside.isError).toBe(true)
    const folder = await open.execute({ path: 'sub' })
    expect(folder.isError).toBe(true)
    expect(folder.text).toContain('folder')
  })
})

describe('B2: a PDF dropped into the chat box (POST /pdf-text)', () => {
  it('returns the text', async () => {
    const res = await createPdfTextRoutes().request('/', {
      method: 'POST',
      body: pdfWithText(['Dropped in the chat']),
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { text: string }
    expect(body.text).toContain('Dropped in the chat')
  })

  it('answers in plain words for a file that is not a PDF', async () => {
    const res = await createPdfTextRoutes().request('/', {
      method: 'POST',
      body: new TextEncoder().encode('not a pdf'),
    })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'Sumo could not read this PDF.' })
  })
})
