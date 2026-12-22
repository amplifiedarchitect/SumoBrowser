/**
 * Sumo: the agent server and the app extension carry one version, so
 * Settings > Diagnostics shows the same number for both (a server version
 * behind the extension's reads as an old server).
 */
import { describe, expect, it } from 'bun:test'
import app from '../../app/package.json'
import server from '../package.json'

describe('one version for the agent', () => {
  it('the server version is the app extension version', () => {
    expect(server.version).toBe(app.version)
  })
})
