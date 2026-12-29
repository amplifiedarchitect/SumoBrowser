#!/usr/bin/env bun
/**
 * @license
 * Copyright 2025 BrowserOS
 *
 * Sumo Server - Entry Point
 */

if (typeof Bun === 'undefined') {
  console.error('Error: This application requires Bun runtime.')
  console.error(
    'Please install Bun from https://bun.sh and run with: bun src/index.ts',
  )
  process.exit(1)
}

// Import polyfills first
import './lib/polyfill'
// Before anything can fetch: no 300 s cut on a silent model.
import './lib/fetch-no-idle-timeout'
import { EXIT_CODES } from '@sumo/shared/constants/exit-codes'
import { useSumoDir } from '@sumo/shared/paths/sumo-dir'
import { CommanderError } from 'commander'
import { loadServerConfig } from './config'
import { logger } from './lib/logger'
import { isPortInUseError } from './lib/port-binding'
import { Sentry } from './lib/sentry'
import { Application } from './main'

const configResult = loadServerConfig()

if (!configResult.ok) {
  Sentry.captureException(new Error(configResult.error))
  console.error(configResult.error)
  process.exit(EXIT_CODES.GENERAL_ERROR)
}

// Sumo: a promise nobody awaited that fails is logged, never the
// server's death. Bun ends the process on an unhandled rejection; 64 CDP
// timeouts nobody held did that mid-run and the user's thread vanished. An
// uncaught exception is logged with its stack before the process ends (the
// browser's server manager starts a new one).
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection (server kept running)', {
    error: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  })
})
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception, server exiting', {
    error: error.message,
    stack: error.stack,
  })
  logger.flushSync()
  process.exit(EXIT_CODES.GENERAL_ERROR)
})

if (configResult.value.stateDir) useSumoDir(configResult.value.stateDir)
const app = new Application(configResult.value)

try {
  await app.start()
} catch (error) {
  if (error instanceof CommanderError) {
    process.exit(error.exitCode)
  }
  if (isPortInUseError(error)) {
    process.exit(EXIT_CODES.PORT_CONFLICT)
  }
  Sentry.captureException(error)
  console.error('Failed to start server:', error)
  process.exit(EXIT_CODES.GENERAL_ERROR)
}

process.on('SIGINT', () => void app.stop('SIGINT'))
process.on('SIGTERM', () => void app.stop('SIGTERM'))
