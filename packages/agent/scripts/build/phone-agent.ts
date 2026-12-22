#!/usr/bin/env bun
/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Bundles Sumo's agent for the phone app (apps/server/src/phone-agent/main.ts, "Connect Cloud
 * Agent"): one JavaScript file for the Node inside the app, the database's migrations beside it, and
 * providers.json, the cloud providers of the desktop's own Settings (names, addresses, models, where
 * to get a key) for the app's screens, and THIRD_PARTY_LICENSES.txt, the licenses of the npm
 * packages in the bundle. The desktop's modules go in unchanged but three that need Bun
 * or a listener: bun:sqlite, @sentry/bun and the sign-ins' store (phone-agent/shims, oauth.ts).
 *
 *   bun scripts/build/phone-agent.ts --out DIR
 */
import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { wasmBinaryPlugin } from '@sumo/build-server-tools'
import type { BunPlugin } from 'bun'
import { thirdPartyLicenses } from './phone-agent/licenses'

const { values } = parseArgs({ options: { out: { type: 'string' } } })
if (!values.out) {
  console.error('usage: bun scripts/build/phone-agent.ts --out DIR')
  process.exit(2)
}
const out = resolve(values.out)
const server = resolve(import.meta.dir, '../../apps/server')
const phone = join(server, 'src/phone-agent')
const desktopSignIns = join(server, 'src/lib/clients/oauth')

const { version } = await Bun.file(join(server, 'package.json')).json()

const phoneModules: BunPlugin = {
  name: 'phone-modules',
  setup(build) {
    build.onResolve({ filter: /^bun:sqlite$/ }, () => ({
      path: join(phone, 'shims/bun-sqlite.ts'),
    }))
    build.onResolve({ filter: /^@sentry\/bun$/ }, () => ({
      path: join(phone, 'shims/sentry.ts'),
    }))
    // By the file it names, not by its spelling: a second store would never hold a sign-in.
    build.onResolve({ filter: /(^|\/)oauth$/ }, (args) =>
      resolve(dirname(args.importer), args.path) === desktopSignIns
        ? { path: join(phone, 'oauth.ts') }
        : undefined,
    )
  },
}

const result = await Bun.build({
  entrypoints: [join(phone, 'main.ts')],
  target: 'node',
  format: 'esm',
  minify: { syntax: true, whitespace: true, identifiers: false },
  external: ['node-pty'],
  define: {
    'process.env.NODE_ENV': '"production"',
    'process.env.SENTRY_DSN': '""',
    'process.env.LOG_LEVEL': '"info"',
    'Bun.sleep': 'globalThis.__sumoSleep',
    __SUMO_VERSION__: JSON.stringify(version),
  },
  banner:
    'globalThis.__sumoSleep = (ms) => new Promise((r) => setTimeout(r, ms));',
  plugins: [phoneModules, wasmBinaryPlugin()],
  metafile: true,
  throw: false,
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}
const bundled = Object.keys(result.metafile?.inputs ?? {}).map((file) =>
  resolve(file),
)
if (bundled.includes(join(desktopSignIns, 'index.ts'))) {
  console.error(
    'the desktop sign-in store is in the bundle, beside the phone one',
  )
  process.exit(1)
}
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
const [bundle, ...rest] = result.outputs
await writeFile(join(out, 'agent.mjs'), await bundle.text())
for (const extra of rest) {
  await writeFile(
    join(out, extra.path.replace(/^.*[\\/]/, '')),
    Buffer.from(await extra.arrayBuffer()),
  )
}
await cp(join(server, 'src/lib/db/migrations'), join(out, 'db/migrations'), {
  recursive: true,
})
const licenses = await thirdPartyLicenses(
  Object.keys(result.metafile?.inputs ?? {}),
  process.cwd(),
)
if (!licenses) {
  console.error('no npm package found among the bundled files')
  process.exit(1)
}
await writeFile(join(out, 'THIRD_PARTY_LICENSES.txt'), licenses)

// The providers, as the desktop's Settings lists them; the local ones stay with SumoLink.
const app = resolve(import.meta.dir, '../../apps/app')
const {
  getDefaultBaseUrlForProviders,
  providerTemplates,
  providerTypeOptions,
} = await import(join(app, 'lib/llm-providers/providerTemplates.ts'))
const { categoryForTemplate, ADD_PROVIDER_CATEGORY_LABELS } = await import(
  join(app, 'screens/ai-settings/add-provider.helpers.ts')
)
const { getModelsForProvider } = await import(
  join(app, 'screens/ai-settings/models.ts')
)
const providers = ['subscription', 'api-key'].flatMap((category) =>
  providerTypeOptions
    .filter(
      (option: { value: string }) =>
        categoryForTemplate(option.value) === category,
    )
    .map((option: { value: string; label: string }) => {
      const template = providerTemplates.find(
        (candidate: { id: string }) => candidate.id === option.value,
      )
      return {
        type: option.value,
        name: option.label,
        group: ADD_PROVIDER_CATEGORY_LABELS[category as 'api-key'],
        signIn: category === 'subscription',
        baseUrl:
          getDefaultBaseUrlForProviders(option.value) ||
          (template?.defaultBaseUrl ?? ''),
        model: template?.defaultModelId ?? '',
        images: template?.supportsImages ?? true,
        context: template?.contextWindow ?? 128000,
        keyUrl: template?.apiKeyUrl ?? template?.setupGuideUrl ?? '',
        models: getModelsForProvider(option.value).map(
          (model: {
            modelId: string
            contextLength: number
            supportsImages?: boolean
          }) => ({
            id: model.modelId,
            context: model.contextLength,
            images: model.supportsImages ?? template?.supportsImages ?? true,
          }),
        ),
      }
    }),
)
await writeFile(join(out, 'providers.json'), JSON.stringify(providers))
console.log(
  `providers: ${providers.map((p: { name: string; models: unknown[] }) => `${p.name} (${p.models.length})`).join(', ')}`,
)
console.log(
  `phone agent: ${(bundle.size / 1e6).toFixed(1)} MB${rest.length ? ` + ${rest.length} file(s)` : ''} in ${out}`,
)
