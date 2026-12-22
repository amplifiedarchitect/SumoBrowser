import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineWebExtConfig } from 'wxt'

// biome-ignore lint/style/noProcessEnv: config file needs env access
const env = process.env
const legacySharedProfiles = new Set(['/tmp/sumo-dev', '/private/tmp/sumo-dev'])
const configDir = dirname(fileURLToPath(import.meta.url))

/** Returns a worktree-scoped Chromium profile for local Sumo dev runs. */
function defaultChromiumProfile(): string {
  const agentRoot = resolve(configDir, '../..')
  const worktreeRoot = resolve(agentRoot, '../..')
  const label = sanitizeProfileLabel(basename(worktreeRoot)) || 'repo'
  const key = createHash('sha256').update(agentRoot).digest('hex').slice(0, 8)
  return join(tmpdir(), `sumo-dev-${label}-${key}`)
}

function sanitizeProfileLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_.]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Honors explicit profiles but upgrades the old shared temp profile. */
function chromiumProfile(): string {
  const configured = env.SUMO_USER_DATA_DIR?.trim()
  let profile: string
  if (configured && !legacySharedProfiles.has(resolve(configured))) {
    profile = configured
  } else {
    profile = defaultChromiumProfile()
  }
  mkdirSync(profile, { recursive: true })
  return profile
}

const chromiumArgs = [
  '--use-mock-keychain',
  // web-ext 9.x launches Chromium with --disable-blink-features=AutomationControlled,
  // which trips Chromium's "unsupported command-line flag" infobar. --test-type
  // marks this as a dev browser and suppresses that banner.
  '--test-type',
  '--show-component-extension-options',
  '--disable-sumo-server',
  '--disable-sumo-extensions',
  '--sumo-dock-icon=dev',
]

if (env.SUMO_CDP_PORT) {
  chromiumArgs.push(`--remote-debugging-port=${env.SUMO_CDP_PORT}`)
}
if (env.SUMO_SERVER_PORT) {
  chromiumArgs.push(`--sumo-mcp-port=${env.SUMO_SERVER_PORT}`)
  chromiumArgs.push(`--sumo-server-port=${env.SUMO_SERVER_PORT}`)
  // --disable-sumo-server means no proxy is running, so proxy port falls back to server port
  chromiumArgs.push(`--sumo-proxy-port=${env.SUMO_SERVER_PORT}`)
}
if (env.SUMO_EXTENSION_PORT) {
  chromiumArgs.push(`--sumo-extension-port=${env.SUMO_EXTENSION_PORT}`)
}

export default defineWebExtConfig({
  binaries: {
    chrome: env.SUMO_BINARY || '/Applications/Sumo.app/Contents/MacOS/Sumo',
  },
  chromiumArgs,
  chromiumProfile: chromiumProfile(),
  keepProfileChanges: true,
  startUrls: ['chrome://newtab'],
})
