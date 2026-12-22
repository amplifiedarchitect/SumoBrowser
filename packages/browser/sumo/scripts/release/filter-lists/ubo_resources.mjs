// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// ubo_resources.mjs <uBlock tree>: uBlock Origin's redirect resources and scriptlets as adblock-rust
// resources, printed as {redirects, scriptlets} (build_lists.py runs it, with no network).
//   redirects:  src/js/redirect-resources.js + src/web_accessible_resources, as adblock-rust's
//               resource assembler reads them (an entry with params has no support in the engine)
//   scriptlets: src/js/resources/scriptlets.js, as brave-core-crx-packager's generateResources writes them
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tree = process.argv[2]
const load = (path) => import(pathToFileURL(join(tree, path)).href)

const MIME = {
  css: 'text/css',
  gif: 'image/gif',
  html: 'text/html',
  js: 'application/javascript',
  json: 'application/json',
  mp3: 'audio/mp3',
  mp4: 'video/mp4',
  png: 'image/png',
  txt: 'text/plain',
  xml: 'text/xml',
}
const mime = (name) =>
  (name.includes('.') && MIME[name.slice(name.lastIndexOf('.') + 1)]) || 'application/octet-stream'

const { default: redirectMap } = await load('src/js/redirect-resources.js')
const redirects = [...redirectMap]
  // google-ima-dai.js: the packager leaves it out.
  .filter(([name, props]) => !props.params && name !== 'google-ima-dai.js')
  .map(([name, props]) => ({
    name,
    aliases: [props.alias ?? []].flat(),
    kind: { mime: mime(name) },
    content: readFileSync(join(tree, 'src/web_accessible_resources', name)).toString('base64'),
  }))

const { builtinScriptlets } = await load('src/js/resources/scriptlets.js')
const names = new Set(builtinScriptlets.map((s) => s.name))
const scriptlets = builtinScriptlets.map((s) => {
  for (const d of s.dependencies ?? []) {
    if (!names.has(d)) throw new Error(`${s.name} needs ${d}, which uBlock does not have`)
  }
  return {
    name: s.name,
    aliases: s.aliases ?? [],
    kind: { mime: 'application/javascript' },
    content: Buffer.from(s.fn.toString()).toString('base64'),
    dependencies: s.dependencies ?? [],
  }
})

process.stdout.write(JSON.stringify({ redirects, scriptlets }))
