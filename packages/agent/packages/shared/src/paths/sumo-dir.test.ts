import { describe, expect, it } from 'bun:test'
import { getSumoDir, getUserSumoDir, useSumoDir } from './sumo-dir'

describe('getSumoDir', () => {
  it("is the browser's folder once given, whatever the environment says", () => {
    const before = process.env.SUMO_DIR
    process.env.SUMO_DIR = '/from/the/environment'
    try {
      expect(getSumoDir()).toBe('/from/the/environment')
      useSumoDir('/data folder/.sumo/assistant')
      expect(getSumoDir()).toBe('/data folder/.sumo/assistant')
      expect(getUserSumoDir()).toBe('/from/the/environment')
      expect(process.env.SUMO_DIR).toBe('/from/the/environment')
    } finally {
      useSumoDir('')
      if (before === undefined) delete process.env.SUMO_DIR
      else process.env.SUMO_DIR = before
    }
  })
})
