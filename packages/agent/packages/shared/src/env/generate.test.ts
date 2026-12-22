import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { generateEnvExample } from './generate'
import { ENV_REGISTRY } from './registry'

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

describe('ENV_REGISTRY', () => {
  test('contains the root env consolidation key census in order', () => {
    expect(ENV_REGISTRY.map((spec) => spec.key)).toEqual([
      'CDP_PROTOCOL_JSON',
      'SUMO_BINARY',
      'SUMO_CDP_PORT',
      'SUMO_SERVER_PORT',
      'SUMO_EXTENSION_PORT',
      'VITE_PUBLIC_SENTRY_DSN',
      'VITE_ALPHA_FEATURES',
      'SENTRY_AUTH_TOKEN',
      'SENTRY_ORG',
      'SENTRY_PROJECT',
      'VITE_SUMO_CLAW_API_URL',
      'SUMO_USER_DATA_DIR',
      'SUMO_CLAW_CDP_PORT',
      'CLAW_PLAYWRIGHT_RUN',
      'CLAW_SENTRY_DSN',
      'SUMO_TRUSTED_ORIGINS',
      'SENTRY_DSN',
      'NODE_ENV',
      'LOG_LEVEL',
      'SUMO_AI_SDK_DEVTOOLS',
      'SUMO_TEST_HEADLESS',
      'R2_ACCOUNT_ID',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET',
      'ESIGNER_USERNAME',
      'ESIGNER_PASSWORD',
      'ESIGNER_TOTP_SECRET',
      'ESIGNER_CREDENTIAL_ID',
    ])
    expect(ENV_REGISTRY.map((spec) => spec.key)).not.toContain(
      'R2_UPLOAD_PREFIX',
    )
    expect(ENV_REGISTRY.map((spec) => spec.key)).not.toContain(
      'R2_DOWNLOAD_PREFIX',
    )
  })

  test('registers the eSigner inputs', () => {
    const specs = Object.fromEntries(
      ENV_REGISTRY.map((spec) => [spec.key, spec]),
    )

    expect(specs.ESIGNER_USERNAME).toMatchObject({
      section: 'sign',
      secret: false,
      modes: { production: { value: '' } },
    })
    expect(specs.ESIGNER_PASSWORD).toMatchObject({
      section: 'sign',
      secret: true,
      modes: { production: { value: '' } },
    })
    expect(specs.ESIGNER_TOTP_SECRET).toMatchObject({
      section: 'sign',
      secret: true,
      modes: { production: { value: '' } },
    })
    expect(specs.ESIGNER_CREDENTIAL_ID).toMatchObject({
      section: 'sign',
      secret: false,
      modes: { production: { value: '' } },
    })
  })
})

describe('generateEnvExample', () => {
  test('is deterministic', () => {
    expect(generateEnvExample('development')).toBe(
      generateEnvExample('development'),
    )
    expect(generateEnvExample('production')).toBe(
      generateEnvExample('production'),
    )
  })

  test('renders eSigner inputs for production', () => {
    const production = generateEnvExample('production')

    expect(production).toContain('\n# --- sign ---\n')
    expect(production).toContain('\nESIGNER_USERNAME=\n')
    expect(production).toContain('\nESIGNER_PASSWORD=\n')
    expect(production).toContain('\nESIGNER_TOTP_SECRET=\n')
    expect(production).toContain('\nESIGNER_CREDENTIAL_ID=\n')
    expect(production.indexOf('# --- sign ---')).toBeGreaterThan(
      production.indexOf('# --- upload ---'),
    )
  })

  test.each([
    ['development', '.env.development.example'],
    ['production', '.env.production.example'],
  ] as const)('matches committed %s example', (mode, file) => {
    expect(generateEnvExample(mode)).toBe(
      readFileSync(join(ROOT_DIR, file), 'utf8'),
    )
  })
})
