/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: a PDF dropped into the chat box becomes text the model
 * reads. The panel posts the file's bytes; the text comes back page by page.
 * Local only; nothing is kept.
 */

import { Hono } from 'hono'
import { readPdfText } from '../../tools/filesystem/pdf-text'

/** Bigger PDFs go in the working folder and are read with filesystem_read. */
export const MAX_PDF_BYTES = 25 * 1024 * 1024

export function createPdfTextRoutes() {
  return new Hono().post('/', async (c) => {
    const declared = Number(c.req.header('content-length') ?? 0)
    if (declared > MAX_PDF_BYTES) {
      return c.json({ error: 'This PDF is over 25 MB.' }, 413)
    }
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.byteLength === 0) {
      return c.json({ error: 'The file is empty.' }, 400)
    }
    if (bytes.byteLength > MAX_PDF_BYTES) {
      return c.json({ error: 'This PDF is over 25 MB.' }, 413)
    }
    try {
      return c.json({ text: await readPdfText(bytes) })
    } catch {
      return c.json({ error: 'Sumo could not read this PDF.' }, 422)
    }
  })
}
