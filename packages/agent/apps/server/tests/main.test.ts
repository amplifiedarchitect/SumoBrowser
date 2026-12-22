/**
 * @license
 * Copyright 2025 BrowserOS
 */

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test'

const config = {
  cdpPort: 9222,
  serverPort: 9100,
  agentPort: 9100,
  extensionPort: null,
  resourcesDir: '/tmp/sumo-resources',
  executionDir: '/tmp/sumo-execution',
  launchKey: 'a1'.repeat(32),
  mcpPortKey: null,
  cdpBrowserPath: null,
  mcpPort: null,
  aiSdkDevtoolsEnabled: false,
}

describe('Application.start', () => {
  afterEach(() => {
    mock.restore()
    mock.clearAllMocks()
  })

  it('starts with the CDP backend only', async () => {
    const {
      Application,
      browserModule,
      cdpConnect,
      createHttpServer,
      loggerError,
      loggerInfo,
      loggerWarn,
    } = await setupApplicationTest()
    const app = new Application(config)

    await app.start()

    expect(cdpConnect).toHaveBeenCalledTimes(1)
    expect(createHttpServer).toHaveBeenCalledTimes(1)
    expect(createHttpServer.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        browser: expect.any(browserModule.Browser),
      }),
    )
    expect(createHttpServer.mock.calls[0]?.[0]).not.toHaveProperty('controller')
    expect(loggerInfo).toHaveBeenCalled()
    expect(loggerWarn).not.toHaveBeenCalled()
    expect(loggerError).not.toHaveBeenCalled()
  })

  it('stores the database below the Sumo directory instead of the execution directory', async () => {
    const originalSumoDir = process.env.SUMO_DIR
    process.env.SUMO_DIR = '/tmp/sumo-dogfood'

    try {
      const { Application, initializeDb } = await setupApplicationTest()
      const app = new Application(config)

      await app.start()

      expect(initializeDb).toHaveBeenCalledWith({
        dbPath: '/tmp/sumo-dogfood/db/sumo.sqlite',
        resourcesDir: config.resourcesDir,
      })
    } finally {
      if (originalSumoDir === undefined) {
        delete process.env.SUMO_DIR
      } else {
        process.env.SUMO_DIR = originalSumoDir
      }
    }
  })

  it('keys local records by installation.json and sends it nowhere', async () => {
    const {
      Application,
      identityInitialize,
      installationId,
      sentrySetContext,
      sentrySetUser,
    } = await setupApplicationTest()
    const app = new Application(config)

    await app.start()

    expect(identityInitialize).toHaveBeenCalledWith({
      installId: installationId,
    })
    expect(sentrySetUser).not.toHaveBeenCalled()
    expect(JSON.stringify(sentrySetContext.mock.calls)).not.toContain(
      installationId,
    )
  })
})

async function setupApplicationTest() {
  const apiServer = await import('../src/api/server')
  const browserModule = await import('@sumo/browser-core/browser')
  const cdpModule = await import('@sumo/browser-core/backends/cdp')
  const sumoDir = await import('../src/lib/sumo-dir')
  const dbModule = await import('../src/lib/db')
  const identityModule = await import('../src/lib/identity')
  const installationIdModule = await import('../src/lib/installation-id')
  const loggerModule = await import('../src/lib/logger')
  const sentryModule = await import('../src/lib/sentry')

  const createHttpServer = spyOn(apiServer, 'createHttpServer')
  createHttpServer.mockImplementation(async () => ({}) as never)

  const cdpConnect = mock(async () => {})
  spyOn(cdpModule.CdpBackend.prototype, 'connect').mockImplementation(
    cdpConnect,
  )

  spyOn(sumoDir, 'cleanOldSessions').mockImplementation(async () => {})
  spyOn(sumoDir, 'ensureSumoDir').mockImplementation(async () => {})
  spyOn(sumoDir, 'writeServerConfig').mockImplementation(async () => {})
  spyOn(sumoDir, 'removeServerConfigSync').mockImplementation(() => {})

  const initializeDb = spyOn(dbModule, 'initializeDb').mockImplementation(
    () =>
      ({
        path: '/tmp/sumo-state/db/sumo.sqlite',
        migrationsDir: '/tmp/sumo-resources/db/migrations',
        sqlite: { close: () => {} },
        db: {},
      }) as never,
  )
  const installationId = '2e087632-1f4e-4ee7-b8bb-cf8ad53e91a8'
  spyOn(installationIdModule, 'loadOrCreateInstallationId').mockImplementation(
    async () => installationId,
  )
  const identityInitialize = spyOn(
    identityModule.identity,
    'initialize',
  ).mockImplementation(() => {})
  spyOn(identityModule.identity, 'getSumoId').mockImplementation(
    () => 'sumo-id',
  )

  const loggerInfo = spyOn(loggerModule.logger, 'info').mockImplementation(
    () => {},
  )
  const loggerWarn = spyOn(loggerModule.logger, 'warn').mockImplementation(
    () => {},
  )
  spyOn(loggerModule.logger, 'debug').mockImplementation(() => {})
  const loggerError = spyOn(loggerModule.logger, 'error').mockImplementation(
    () => {},
  )
  spyOn(loggerModule.logger, 'setLogFile').mockImplementation(() => {})

  const sentrySetContext = spyOn(
    sentryModule.Sentry,
    'setContext',
  ).mockImplementation(() => {})
  const sentrySetUser = spyOn(
    sentryModule.Sentry,
    'setUser',
  ).mockImplementation(() => {})
  spyOn(sentryModule.Sentry, 'captureException').mockImplementation(() => {})

  const { Application } = await import('../src/main')
  return {
    Application,
    browserModule,
    cdpConnect,
    createHttpServer,
    loggerError,
    loggerInfo,
    loggerWarn,
    initializeDb,
    identityInitialize,
    installationId,
    sentrySetContext,
    sentrySetUser,
  }
}
