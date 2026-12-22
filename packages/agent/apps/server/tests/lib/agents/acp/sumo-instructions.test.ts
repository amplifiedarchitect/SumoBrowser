/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  acpWorkspaceDir,
  ensureAcpWorkspace,
  SUMO_ACP_INSTRUCTIONS,
} from '../../../../src/lib/agents/acp/sumo-instructions'

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
  )
})

describe('acpWorkspaceDir', () => {
  it('is a stable path under the Sumo dir', () => {
    expect(acpWorkspaceDir('/home/x/.sumo')).toBe(
      '/home/x/.sumo/agents/acp-workspace',
    )
  })
})

describe('ensureAcpWorkspace', () => {
  it('creates the workspace and writes CLAUDE.md and AGENTS.md with the instructions', async () => {
    const sumoDir = await mkdtemp(join(tmpdir(), 'acp-instructions-'))
    dirs.push(sumoDir)

    const workspace = await ensureAcpWorkspace(sumoDir)
    expect(workspace).toBe(acpWorkspaceDir(sumoDir))

    const claude = await readFile(join(workspace, 'CLAUDE.md'), 'utf8')
    const agents = await readFile(join(workspace, 'AGENTS.md'), 'utf8')
    expect(claude).toBe(SUMO_ACP_INSTRUCTIONS)
    expect(agents).toBe(SUMO_ACP_INSTRUCTIONS)
    expect(claude).toContain('use only the MCP server named')
    expect(claude).toContain('browseros-neo')
  })

  it('is idempotent across repeated calls', async () => {
    const sumoDir = await mkdtemp(join(tmpdir(), 'acp-instructions-'))
    dirs.push(sumoDir)

    await ensureAcpWorkspace(sumoDir)
    const workspace = await ensureAcpWorkspace(sumoDir)
    expect(await readFile(join(workspace, 'CLAUDE.md'), 'utf8')).toBe(
      SUMO_ACP_INSTRUCTIONS,
    )
  })
})
