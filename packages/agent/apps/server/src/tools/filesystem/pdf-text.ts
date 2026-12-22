/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: "I put a PDF in there, examine it." filesystem_read
 * reads a PDF's text, page by page (unpdf: pdf.js built for Bun and Node,
 * MIT). A PDF with no text layer (a scan) says so, so the agent opens it in a
 * tab and looks at it instead.
 */

import { extractText, getDocumentProxy } from 'unpdf'

export async function readPdfText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  const { totalPages, text } = await extractText(pdf, { mergePages: false })
  const pages = (Array.isArray(text) ? text : [text]).map(
    (page, index) =>
      `--- Page ${index + 1} of ${totalPages} ---\n${page.trim()}`,
  )
  const hasText = pages.some((page) =>
    page.split('\n').slice(1).join('').trim(),
  )
  if (!hasText) {
    return `(This PDF has ${totalPages} page${totalPages === 1 ? '' : 's'} and no text layer: it is scanned images. Open it in a tab (open_file) and take a screenshot to read it.)`
  }
  return pages.join('\n\n')
}
