/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * What the installed program starts with: it loads Sumo's own code, the file the build embeds
 * beside it, or with --code=<file> first the packed code of an update. Each is loaded under its own
 * file name, so import.meta.url stays a real file address (a blob's has none on Windows).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { CODE_FLAG, markInstalledProgram } from './lib/installed-program'

Bun.plugin({
  name: 'sumo-code',
  setup(build) {
    build.onLoad({ filter: /[\\/]server[^\\/]*\.code(\.gz)?$/ }, ({ path }) => {
      const file = readFileSync(path)
      return {
        contents: path.endsWith('.gz') ? gunzipSync(file) : file,
        loader: 'js',
      }
    })
  },
})

const first = process.argv[2] ?? ''
const updateCode = first.startsWith(CODE_FLAG)
  ? first.slice(CODE_FLAG.length)
  : null
if (updateCode) process.argv.splice(2, 1)
markInstalledProgram(updateCode)
await import(
  updateCode ?? join(import.meta.dir, (Bun.embeddedFiles[0] as File).name)
)
