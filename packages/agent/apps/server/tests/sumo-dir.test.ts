/**
 * @license
 * Copyright 2025 BrowserOS
 */

import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { PATHS } from '@sumo/shared/constants/paths'
import { logger } from '../src/lib/logger'
import {
  ensureSumoDir,
  getCacheDir,
  getDbPath,
  getSessionsDir,
  getSumoDir,
  getToolOutputDir,
  logDevelopmentSumoDir,
  TOOL_OUTPUT_DIR_MODE,
  writeToolOutputFile,
} from '../src/lib/sumo-dir'

describe('getSumoDir', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalSumoDir = process.env.SUMO_DIR

  beforeEach(() => {
    delete process.env.NODE_ENV
    delete process.env.SUMO_DIR
  })

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = originalNodeEnv
    }

    if (originalSumoDir === undefined) {
      delete process.env.SUMO_DIR
    } else {
      process.env.SUMO_DIR = originalSumoDir
    }
  })

  it('uses a separate home directory in development', () => {
    process.env.NODE_ENV = 'development'

    expect(getSumoDir()).toBe(join(homedir(), '.sumo-dev'))
  })

  it('uses the standard home directory outside development', () => {
    process.env.NODE_ENV = 'test'

    expect(getSumoDir()).toBe(join(homedir(), PATHS.SUMO_DIR_NAME))
  })

  it('logs the resolved development directory path', () => {
    process.env.NODE_ENV = 'development'
    const originalInfo = logger.info
    const info = mock(() => {})
    logger.info = info

    try {
      logDevelopmentSumoDir()

      expect(info).toHaveBeenCalledWith(
        `Using development Sumo directory: ${join(homedir(), '.sumo-dev')}`,
      )
    } finally {
      logger.info = originalInfo
    }
  })

  it('does not log a development directory outside development', () => {
    process.env.NODE_ENV = 'test'
    const originalInfo = logger.info
    const info = mock(() => {})
    logger.info = info

    try {
      logDevelopmentSumoDir()

      expect(info).not.toHaveBeenCalled()
    } finally {
      logger.info = originalInfo
    }
  })

  it('uses the development cache directory in development', () => {
    process.env.NODE_ENV = 'development'

    expect(getCacheDir()).toBe(join(homedir(), '.sumo-dev', 'cache'))
  })

  it('uses the Sumo directory for the sqlite database', () => {
    process.env.NODE_ENV = 'development'

    expect(getDbPath()).toBe(
      join(
        homedir(),
        PATHS.DEV_SUMO_DIR_NAME,
        PATHS.DB_DIR_NAME,
        PATHS.DB_FILE_NAME,
      ),
    )
  })

  it('uses the standard Sumo directory for the sqlite database outside development', () => {
    process.env.NODE_ENV = 'test'

    expect(getDbPath()).toBe(
      join(
        homedir(),
        PATHS.SUMO_DIR_NAME,
        PATHS.DB_DIR_NAME,
        PATHS.DB_FILE_NAME,
      ),
    )
  })

  it('uses the standard cache directory outside development', () => {
    process.env.NODE_ENV = 'test'

    expect(getCacheDir()).toBe(join(homedir(), PATHS.SUMO_DIR_NAME, 'cache'))
  })
  it('creates only the startup-owned directories during startup setup', async () => {
    const sumoDir = mkdtempSync(join(tmpdir(), 'sumo-dir-test-'))
    process.env.SUMO_DIR = sumoDir

    try {
      await ensureSumoDir()

      expect(existsSync(getSessionsDir())).toBe(true)
      expect(existsSync(join(sumoDir, 'tool-output'))).toBe(true)
      expect(existsSync(join(sumoDir, 'cache', 'vm'))).toBe(false)
      expect(existsSync(join(sumoDir, 'vm'))).toBe(false)
      expect(existsSync(join(sumoDir, 'lazy-monitoring'))).toBe(false)
      expect(existsSync(join(sumoDir, 'lazy-monitoring', 'runs'))).toBe(false)
    } finally {
      rmSync(sumoDir, { recursive: true, force: true })
    }
  })

  it('locks down the tool output directory permissions', async () => {
    const sumoDir = mkdtempSync(join(tmpdir(), 'sumo-dir-test-'))
    process.env.SUMO_DIR = sumoDir

    try {
      const rawOutputDir = join(sumoDir, 'tool-output')
      const createdOutputDir = await getToolOutputDir()
      expect(createdOutputDir).toBe(realpathSync(rawOutputDir))
      if (process.platform !== 'win32') {
        chmodSync(rawOutputDir, 0o777)
      }

      const outputDir = await getToolOutputDir()

      expect(outputDir).toBe(realpathSync(rawOutputDir))
      if (process.platform !== 'win32') {
        expect(statSync(outputDir).mode & 0o777).toBe(TOOL_OUTPUT_DIR_MODE)
      }
    } finally {
      rmSync(sumoDir, { recursive: true, force: true })
    }
  })

  it('does not overwrite existing generated tool output files', async () => {
    const sumoDir = mkdtempSync(join(tmpdir(), 'sumo-dir-test-'))
    process.env.SUMO_DIR = sumoDir

    try {
      const outputDir = await getToolOutputDir()
      const outputPath = join(outputDir, 'existing.txt')
      writeFileSync(outputPath, 'original')

      await expect(
        writeToolOutputFile(outputPath, 'replacement'),
      ).rejects.toThrow('EEXIST')
    } finally {
      rmSync(sumoDir, { recursive: true, force: true })
    }
  })
})
