import {
  parseSidecarConfigFile,
  type SidecarConfig,
} from '@sumo/shared/schemas/sidecar-config'
import { Command } from 'commander'
import { z } from 'zod'
import { INLINED_ENV, REQUIRED_FOR_PRODUCTION } from './env'
import { VERSION } from './version'

const portSchema = z.number().int().min(1).max(65535)

const ServerConfigSchema = z.object({
  cdpPort: portSchema,
  serverPort: portSchema,
  agentPort: portSchema,
  extensionPort: portSchema.nullable(),
  resourcesDir: z.string().min(1),
  executionDir: z.string().min(1),
  /** The assistant's own data in this data folder (sumo-dir.ts). */
  stateDir: z.string().min(1).optional(),
  /** Sumo's per-launch key; null only for a development server started by hand. */
  launchKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  /** The key the database's secrets are sealed with (lib/db/secret.ts); absent when the browser gave none. */
  databaseKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullish(),
  /** The browser's private DevTools socket path; null under a hand-typed --remote-debugging-port. */
  cdpBrowserPath: z
    .string()
    .regex(/^\/devtools\/browser\/[0-9a-f]{64}$/)
    .nullable(),
  /** The secret only the browser's MCP port adds; /mcp is served to it alone. */
  mcpPortKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  /** The browser's MCP port and the user's key for it, for the coding agents Sumo launches. */
  mcpPort: z
    .object({
      port: portSchema,
      key: z.string().regex(/^sumo_[A-Za-z0-9_-]{43}$/),
    })
    .nullable(),
  instanceSumoVersion: z.string().optional(),
  instanceChromiumVersion: z.string().optional(),
  aiSdkDevtoolsEnabled: z.boolean(),
})

export type ServerConfig = z.infer<typeof ServerConfigSchema>

export type ConfigResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string }

interface ParsedCliArgs {
  configPath: string
}

/** Loads Sumo server config from the sidecar JSON file passed by Chromium. */
export function loadServerConfig(
  argv: string[] = process.argv,
): ConfigResult<ServerConfig> {
  const cli = parseCliArgs(argv)
  if (!cli.ok) return cli

  const sidecar = parseSidecarConfigFile(cli.value.configPath)
  if (!sidecar.ok) return sidecar

  const projected = projectServerConfig(sidecar.value)
  if (!projected.ok) return projected

  const inlinedValidation = validateInlinedEnv()
  if (!inlinedValidation.ok) return inlinedValidation

  return projected
}

function parseCliArgs(argv: string[]): ConfigResult<ParsedCliArgs> {
  const program = new Command()

  try {
    program
      .name('sumo-server')
      .description('Sumo Unified Server - MCP + Agent')
      .version(VERSION)
      .option('--config <path>', 'Path to sidecar JSON configuration file')
      .configureOutput({ writeErr: () => {} })
      .exitOverride((err) => {
        if (err.exitCode === 0) process.exit(0)
        throw err
      })
      .parse(toUserArgs(argv), { from: 'user' })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, error: message }
  }

  const opts = program.opts<{ config?: string }>()
  const configPath = cleanString(opts.config)
  if (program.getOptionValueSource('config') === 'cli' && !configPath) {
    return { ok: false, error: '--config requires a path' }
  }
  if (!configPath) {
    return { ok: false, error: '--config is required' }
  }

  return { ok: true, value: { configPath } }
}

function projectServerConfig(
  sidecar: SidecarConfig,
): ConfigResult<ServerConfig> {
  const missing = requiredSidecarFields(sidecar)
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Invalid server sidecar configuration:\n${missing
        .map((field) => `  - ${field}: Required`)
        .join('\n')}`,
    }
  }

  const result = ServerConfigSchema.safeParse({
    cdpPort: sidecar.ports.cdp,
    serverPort: sidecar.ports.server,
    agentPort: sidecar.ports.server,
    extensionPort: null,
    resourcesDir: sidecar.directories.resources,
    executionDir: sidecar.directories.execution,
    stateDir: sidecar.directories.state,
    ...readBrowserKeys(sidecar.ports.proxy),
    instanceSumoVersion: sidecar.instance.sumo_version,
    instanceChromiumVersion: sidecar.instance.chromium_version,
    aiSdkDevtoolsEnabled: process.env.SUMO_AI_SDK_DEVTOOLS === 'true',
  })
  if (!result.success) {
    return {
      ok: false,
      error: `Invalid server sidecar configuration:\n${formatZodIssues(
        result.error.issues,
      )}`,
    }
  }
  if (process.env.NODE_ENV === 'production' && !result.data.launchKey) {
    // The released server answers only Sumo: started without the browser's
    // key it would answer every local program, so it does not start.
    return { ok: false, error: 'SUMO_LAUNCH_KEY is required' }
  }

  return { ok: true, value: result.data }
}

/**
 * The browser gives its keys in the child's environment, never in the config
 * file on disk. They are read once and taken out of process.env, so no program
 * this server starts (a coding agent, llama-server) inherits them.
 */
export const BROWSER_KEY_ENV = [
  'SUMO_LAUNCH_KEY',
  'SUMO_CDP_PATH',
  'SUMO_MCP_KEY',
  'SUMO_MCP_PORT_KEY',
  'SUMO_DATABASE_KEY',
] as const

function readBrowserKeys(proxyPort: number | undefined): {
  launchKey: string | null
  databaseKey: string | null
  cdpBrowserPath: string | null
  mcpPortKey: string | null
  mcpPort: { port: number; key: string } | null
} {
  const [launchKey, cdpBrowserPath, mcpKey, mcpPortKey, databaseKey] =
    BROWSER_KEY_ENV.map((name) => {
      const value = cleanString(process.env[name]) ?? null
      delete process.env[name]
      return value
    })
  return {
    launchKey: launchKey ?? null,
    databaseKey: databaseKey ?? null,
    cdpBrowserPath: cdpBrowserPath ?? null,
    mcpPortKey: mcpPortKey ?? null,
    mcpPort: mcpKey && proxyPort ? { port: proxyPort, key: mcpKey } : null,
  }
}

function requiredSidecarFields(sidecar: SidecarConfig): string[] {
  const fields: Array<[string, unknown]> = [
    ['ports.server', sidecar.ports.server],
    ['ports.cdp', sidecar.ports.cdp],
    ['directories.resources', sidecar.directories.resources],
    ['directories.execution', sidecar.directories.execution],
  ]
  return fields
    .filter(([, value]) => value === undefined)
    .map(([field]) => field)
}

function validateInlinedEnv(): ConfigResult<void> {
  if (process.env.NODE_ENV !== 'production') {
    return { ok: true, value: undefined }
  }

  const missing: string[] = []
  for (const varName of REQUIRED_FOR_PRODUCTION) {
    if (!INLINED_ENV[varName]) {
      missing.push(varName)
    }
  }

  if (missing.length > 0) {
    return {
      ok: false,
      error: `Missing required environment variables for production:\n${missing.map((v) => `  - ${v}`).join('\n')}`,
    }
  }

  return { ok: true, value: undefined }
}

function toUserArgs(argv: string[]): string[] {
  if (argv.length === 0 || argv[0]?.startsWith('-')) return argv
  return argv[1]?.startsWith('-') ? argv.slice(1) : argv.slice(2)
}

function cleanString(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

function formatZodIssues(issues: z.ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.map(String).join('.') || 'config'
      return `  - ${path}: ${issue.message}`
    })
    .join('\n')
}
