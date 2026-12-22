import { z } from 'zod'

export type EnvMode = 'development' | 'production'
export type EnvSection =
  | 'dev-tools'
  | 'app'
  | 'claw'
  | 'server'
  | 'build'
  | 'upload'
  | 'sign'

export interface EnvExampleEntry {
  value: string
  commented?: boolean
}

export interface EnvKeySpec {
  key: string
  section: EnvSection
  description: string
  secret: boolean
  schema: z.ZodType<string>
  modes: Partial<Record<EnvMode, EnvExampleEntry>>
}

const stringSchema = z.string()
const portSchema = z.string().refine((value) => {
  if (!/^\d+$/.test(value)) {
    return false
  }
  const port = Number(value)
  return port >= 1 && port <= 65535
}, 'integer port between 1 and 65535')

export const ENV_REGISTRY: readonly EnvKeySpec[] = [
  {
    key: 'CDP_PROTOCOL_JSON',
    section: 'dev-tools',
    description: 'CDP protocol JSON input for browser protocol codegen.',
    secret: false,
    schema: stringSchema,
    modes: {
      development: {
        value:
          '/path/to/chromium/src/out/Default_arm64/gen/third_party/blink/public/devtools_protocol/protocol.json',
        commented: true,
      },
    },
  },
  {
    key: 'SUMO_BINARY',
    section: 'dev-tools',
    description: 'Sumo binary used by app and Claw development.',
    secret: false,
    schema: stringSchema,
    modes: {
      development: {
        value: '/Applications/Sumo.app/Contents/MacOS/Sumo',
      },
    },
  },
  {
    key: 'SUMO_CDP_PORT',
    section: 'app',
    description: 'Chromium remote debugging port for app development.',
    secret: false,
    schema: portSchema,
    modes: { development: { value: '9005' } },
  },
  {
    key: 'SUMO_SERVER_PORT',
    section: 'app',
    description: 'Sumo server port, also used as the Claw browser launch port.',
    secret: false,
    schema: portSchema,
    modes: { development: { value: '9105' } },
  },
  {
    key: 'SUMO_EXTENSION_PORT',
    section: 'app',
    description: 'Extension dev server port for app development.',
    secret: false,
    schema: portSchema,
    modes: { development: { value: '9305' } },
  },
  {
    key: 'VITE_PUBLIC_SENTRY_DSN',
    section: 'app',
    description: 'Browser bundle Sentry DSN.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: '' } },
  },
  {
    key: 'VITE_ALPHA_FEATURES',
    section: 'app',
    description: 'Alpha feature flag for the browser bundle.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: 'true' } },
  },
  {
    key: 'SENTRY_AUTH_TOKEN',
    section: 'app',
    description: 'Sentry auth token for source-map uploads.',
    secret: true,
    schema: stringSchema,
    modes: { development: { value: '' } },
  },
  {
    key: 'SENTRY_ORG',
    section: 'app',
    description: 'Sentry organization for source-map uploads.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: '' } },
  },
  {
    key: 'SENTRY_PROJECT',
    section: 'app',
    description: 'Sentry project for source-map uploads.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: '' } },
  },
  {
    key: 'VITE_SUMO_CLAW_API_URL',
    section: 'claw',
    description:
      'Optional Claw API base URL override; tools/dev injects this in dev:claw flows and real env wins.',
    secret: false,
    schema: stringSchema,
    modes: {
      development: { value: 'http://127.0.0.1:9200', commented: true },
    },
  },
  {
    key: 'SUMO_USER_DATA_DIR',
    section: 'claw',
    description:
      'Optional Chromium user data directory override for Claw dev browser launches.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: '/tmp/my-sumo-dev', commented: true } },
  },
  {
    key: 'SUMO_CLAW_CDP_PORT',
    section: 'claw',
    description:
      'Optional Chromium remote debugging port override shared by Claw app and server dev.',
    secret: false,
    schema: portSchema,
    modes: { development: { value: '49337', commented: true } },
  },
  {
    key: 'CLAW_PLAYWRIGHT_RUN',
    section: 'claw',
    description:
      'Desktop Playwright MCP run (1 enables, 0 disables). The runtime value overrides the build default.',
    secret: false,
    schema: z.string().regex(/^(?:[01]|\p{White_Space}*)$/u),
    modes: {
      development: { value: '0', commented: true },
      production: { value: '0', commented: true },
    },
  },
  {
    key: 'CLAW_SENTRY_DSN',
    section: 'claw',
    description:
      'Optional Claw server Sentry DSN. Without it, redacted run-failure reports are written to a local log file instead of being sent.',
    secret: true,
    schema: stringSchema,
    modes: {
      development: { value: '', commented: true },
      production: { value: '', commented: true },
    },
  },
  {
    key: 'SUMO_TRUSTED_ORIGINS',
    section: 'server',
    description: 'Trusted origins for local server development.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: '' } },
  },
  {
    key: 'SENTRY_DSN',
    section: 'server',
    description: 'Server Sentry DSN.',
    secret: false,
    schema: stringSchema,
    modes: {
      development: { value: '' },
      production: { value: '' },
    },
  },
  {
    key: 'NODE_ENV',
    section: 'server',
    description: 'Node environment for server and build scripts.',
    secret: false,
    schema: stringSchema,
    modes: {
      development: { value: 'development' },
      production: { value: 'production' },
    },
  },
  {
    key: 'LOG_LEVEL',
    section: 'server',
    description: 'Server log level.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: 'info' }, production: { value: 'info' } },
  },
  {
    key: 'SUMO_AI_SDK_DEVTOOLS',
    section: 'server',
    description:
      'Optional AI SDK DevTools capture toggle for local server runs.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: 'true', commented: true } },
  },
  {
    key: 'SUMO_TEST_HEADLESS',
    section: 'server',
    description: 'Headless browser setting for local server tests.',
    secret: false,
    schema: stringSchema,
    modes: { development: { value: 'true' } },
  },
  {
    key: 'R2_ACCOUNT_ID',
    section: 'upload',
    description: 'R2 account ID for production artifact uploads.',
    secret: true,
    schema: stringSchema,
    modes: { production: { value: '' } },
  },
  {
    key: 'R2_ACCESS_KEY_ID',
    section: 'upload',
    description: 'R2 access key ID for production artifact uploads.',
    secret: true,
    schema: stringSchema,
    modes: { production: { value: '' } },
  },
  {
    key: 'R2_SECRET_ACCESS_KEY',
    section: 'upload',
    description: 'R2 secret access key for production artifact uploads.',
    secret: true,
    schema: stringSchema,
    modes: { production: { value: '' } },
  },
  {
    key: 'R2_BUCKET',
    section: 'upload',
    description: 'R2 bucket for production artifact uploads.',
    secret: false,
    schema: stringSchema,
    modes: { production: { value: 'sumo' } },
  },
  {
    key: 'ESIGNER_USERNAME',
    section: 'sign',
    description: 'Sumo build eSigner username for Windows production signing.',
    secret: false,
    schema: stringSchema,
    modes: { production: { value: '' } },
  },
  {
    key: 'ESIGNER_PASSWORD',
    section: 'sign',
    description: 'Sumo build eSigner password for Windows production signing.',
    secret: true,
    schema: stringSchema,
    modes: { production: { value: '' } },
  },
  {
    key: 'ESIGNER_TOTP_SECRET',
    section: 'sign',
    description:
      'Sumo build eSigner TOTP secret for Windows production signing.',
    secret: true,
    schema: stringSchema,
    modes: { production: { value: '' } },
  },
  {
    key: 'ESIGNER_CREDENTIAL_ID',
    section: 'sign',
    description:
      'Sumo build eSigner credential ID for Windows production signing.',
    secret: false,
    schema: stringSchema,
    modes: { production: { value: '' } },
  },
]

/** Finds a registry entry for callers that validate or report individual keys. */
export function findEnvKeySpec(key: string): EnvKeySpec | undefined {
  return ENV_REGISTRY.find((spec) => spec.key === key)
}
