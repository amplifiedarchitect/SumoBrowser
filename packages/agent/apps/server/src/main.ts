/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import fs from 'node:fs'
import path from 'node:path'
import { CdpBackend } from '@sumo/browser-core/backends/cdp'
import { Browser } from '@sumo/browser-core/browser'
import { EXIT_CODES } from '@sumo/shared/constants/exit-codes'
import { createHttpServer } from './api/server'
import type { ServerConfig } from './config'
import { INLINED_ENV } from './env'
import { initializeDb } from './lib/db'
import { identity } from './lib/identity'
import { loadOrCreateInstallationId } from './lib/installation-id'
import { releaseHeldModels } from './lib/llama-held-models'
import { logger } from './lib/logger'
import { selfHealMcpLinks } from './lib/mcp-manager'
import { isPortInUseError } from './lib/port-binding'
import { Sentry } from './lib/sentry'
import { setServerKeys } from './lib/server-keys'
import { startStallWatch } from './lib/stall-watch'
import {
  cleanOldSessions,
  ensureSumoDir,
  getDbPath,
  getSumoDir,
  removeServerConfigSync,
  writeServerConfig,
} from './lib/sumo-dir'
import { resolveBindHost } from './lib/sumo-flags'
import { VERSION } from './version'

export class Application {
  private config: ServerConfig

  constructor(config: ServerConfig) {
    this.config = config
  }

  async start(): Promise<void> {
    logger.info(`Starting Sumo Server v${VERSION}`)
    logger.debug('Directory config', {
      executionDir: path.resolve(this.config.executionDir),
      resourcesDir: path.resolve(this.config.resourcesDir),
    })

    await this.initCoreServices()

    setServerKeys({
      launchKey: this.config.launchKey,
      mcpPortKey: this.config.mcpPortKey,
      mcpPort: this.config.mcpPort,
    })
    if (!this.config.launchKey) {
      logger.warn(
        'No launch key from the browser: this development server answers every local program',
      )
    }

    if (!this.config.cdpPort) {
      logger.error('CDP port is required in the sidecar config')
      process.exit(EXIT_CODES.GENERAL_ERROR)
    }

    // The browser's private DevTools socket when it gave one, else (a
    // hand-typed --remote-debugging-port) Chromium's own server found by
    // discovery.
    const cdp = new CdpBackend({
      port: this.config.cdpPort,
      browserPath: this.config.cdpBrowserPath ?? undefined,
    })
    try {
      logger.debug(`Connecting to CDP on port ${this.config.cdpPort}`)
      await cdp.connect()
      logger.info(`Connected to CDP on port ${this.config.cdpPort}`)
    } catch (error) {
      return this.handleStartupError('CDP', this.config.cdpPort, error)
    }

    const browser = new Browser(cdp)
    const browserSession = browser.session

    try {
      await createHttpServer({
        port: this.config.serverPort,
        host: resolveBindHost(),
        version: VERSION,
        browser,
        browserSession,
        sumoId: identity.getSumoId(),
        executionDir: this.config.executionDir,
        resourcesDir: this.config.resourcesDir,
        aiSdkDevtoolsEnabled: this.config.aiSdkDevtoolsEnabled,
        onShutdown: () => void this.stop('shutdown-endpoint'),
      })
    } catch (error) {
      this.handleStartupError('HTTP server', this.config.serverPort, error)
    }

    try {
      await writeServerConfig({
        server_port: this.config.serverPort,
        cdp_port: this.config.cdpPort ?? undefined,
        url: `http://127.0.0.1:${this.config.serverPort}`,
        server_version: VERSION,
        sumo_version: this.config.instanceSumoVersion,
        chromium_version: this.config.instanceChromiumVersion,
        sumo_id: identity.getSumoId(),
      })
    } catch (error) {
      logger.warn('Failed to write server config for auto-discovery', {
        error: error instanceof Error ? error.message : String(error),
      })
    }

    // Boot self-heal for the MCP integration. First drops Sumo
    // from any agent no longer in the curated surface, then repairs
    // every remaining agent's Sumo MCP URL against the proxy URL
    // external clients actually reach. The agent server's own
    // `serverPort` is NOT that URL: in production the browser proxies
    // `/mcp` from a separately-configured proxy port. The URL repair
    // only runs when the launching process passes the public URL via
    // `SUMO_MCP_PUBLIC_URL`; otherwise we'd rewrite every agent
    // config with the wrong port. The non-curated cleanup needs no URL
    // and always runs. The UI's install flow records the correct URL
    // per click; this is the boot-time recovery path.
    // The browser's MCP port is the URL
    // external clients reach, and the repair writes the current key with it:
    // after a New key in Settings the server restarts and every agent Sumo
    // was installed into gets the new one.
    const publicMcpUrl =
      process.env.SUMO_MCP_PUBLIC_URL ??
      (this.config.mcpPort
        ? `http://127.0.0.1:${this.config.mcpPort.port}/mcp`
        : undefined)
    selfHealMcpLinks({ currentUrl: publicMcpUrl }).catch((err) => {
      logger.warn('MCP manager self-heal failed; agent configs may be stale', {
        error: err instanceof Error ? err.message : String(err),
      })
    })
    if (!publicMcpUrl) {
      logger.debug(
        'MCP manager URL reconcile skipped — SUMO_MCP_PUBLIC_URL not set',
      )
    }

    logger.info(
      `HTTP server listening on http://127.0.0.1:${this.config.serverPort}`,
    )
    logger.info(
      `Health endpoint: http://127.0.0.1:${this.config.serverPort}/system/health`,
    )

    this.logStartupSummary()
  }

  private stopping = false

  async stop(reason?: string): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    logger.info('Shutting down server...', { reason })
    removeServerConfigSync()
    // Sumo: a model kept "Always loaded" is unloaded as Sumo closes (at most 3 s).
    await releaseHeldModels()

    // Immediate exit keeps the port free; signal exits stay non-zero so Chromium restarts us.
    const code =
      reason === 'SIGTERM' || reason === 'SIGINT'
        ? EXIT_CODES.SIGNAL_KILL
        : EXIT_CODES.SUCCESS
    process.exit(code)
  }

  private async initCoreServices(): Promise<void> {
    this.configureLogDirectory()
    // Sumo: a freeze long enough for the browser to kill the server leaves no
    // log line; the shorter ones before it are logged here.
    startStallWatch((ms) => logger.warn('Event loop stalled', { ms }))
    await ensureSumoDir()
    await cleanOldSessions()

    initializeDb({
      dbPath: getDbPath(),
      resourcesDir: this.config.resourcesDir,
      secretKey: this.config.databaseKey,
    })

    // Sumo: a local key for this install's own records (the OAuth token rows
    // in its database). It never leaves the machine: Sumo has no analytics,
    // and Sentry is not tied to it.
    let installationId: string | undefined
    try {
      installationId = await loadOrCreateInstallationId(getSumoDir())
    } catch (error) {
      // Preserve malformed state instead of silently rotating the key. The
      // server stays usable with an ephemeral key until the file is repaired.
      logger.error('Installation key unavailable', {
        error: error instanceof Error ? error.message : String(error),
      })
    }

    identity.initialize({
      installId: installationId,
    })

    logger.info('Local key ready', { durable: !!installationId })

    if (!INLINED_ENV.SENTRY_DSN) {
      logger.debug('Sentry disabled: missing SENTRY_DSN')
    }

    Sentry.setContext('sumo', {
      product: 'sumo',
      surface: 'server',
      sumo_version: this.config.instanceSumoVersion,
      chromium_version: this.config.instanceChromiumVersion,
      server_version: VERSION,
    })
  }

  private configureLogDirectory(): void {
    const logDir = this.config.executionDir
    const resolvedDir = path.isAbsolute(logDir)
      ? logDir
      : path.resolve(process.cwd(), logDir)

    try {
      fs.mkdirSync(resolvedDir, { recursive: true })
      logger.setLogFile(resolvedDir)
    } catch (error) {
      console.warn(
        `Failed to configure log directory ${resolvedDir}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }
  }

  private handleStartupError(
    serverName: string,
    port: number,
    error: unknown,
  ): never {
    const errorMsg = error instanceof Error ? error.message : String(error)
    logger.error(`Failed to start ${serverName}`, { port, error: errorMsg })
    console.error(
      `[FATAL] Failed to start ${serverName} on port ${port}: ${errorMsg}`,
    )

    if (isPortInUseError(error)) {
      console.error(
        `[FATAL] Port ${port} is already in use. Chromium should try a different port.`,
      )
      process.exit(EXIT_CODES.PORT_CONFLICT)
    }

    Sentry.captureException(error)
    process.exit(EXIT_CODES.GENERAL_ERROR)
  }

  private logStartupSummary(): void {
    logger.info('')
    logger.info('Services running:')
    logger.info(`  HTTP Server: http://127.0.0.1:${this.config.serverPort}`)
    logger.info('')
  }
}
