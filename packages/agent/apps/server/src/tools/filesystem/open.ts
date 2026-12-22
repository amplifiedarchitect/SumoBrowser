/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the assistant opens a file from its working folder in
 * a browser tab, where the user sees it and the agent can look at it: an HTML
 * game it made runs, a PDF, image or text file shows. Only files inside the
 * working folder; the chat service opens the tab (file:// URL).
 */

import { stat } from 'node:fs/promises'
import { type Tool, tool } from 'ai'
import { z } from 'zod/v4'
import {
  executeFilesystemTool,
  resolveWorkspacePath,
  toModelOutput,
} from './utils'

const TOOL_NAME = 'filesystem_open'

/** Opens an absolute file path in a new browser tab; returns what it did. */
export type OpenFileInBrowser = (
  absolutePath: string,
  folder: string,
) => Promise<string>

export function createOpenTool(cwd: string, open: OpenFileInBrowser): Tool {
  return tool({
    description:
      "Open a file from the working folder in a new browser tab, in front, so the user sees it: an HTML page or game you made runs, and a PDF, image or text file shows. Use it when you finish something the user should look at, and to look at a file yourself (then snapshot or screenshot that tab). To read a PDF's text, use filesystem_read instead.",
    inputSchema: z.object({
      path: z
        .string()
        .describe('Path of the file, relative to the working folder.'),
    }),
    execute: (params) =>
      executeFilesystemTool(TOOL_NAME, async () => {
        const resolved = await resolveWorkspacePath(cwd, params.path)
        const info = await stat(resolved)
        if (!info.isFile()) {
          return {
            text: `${params.path} is a folder, not a file. List it with filesystem_ls and open a file in it.`,
            isError: true,
          }
        }
        return { text: await open(resolved, cwd) }
      }),
    toModelOutput,
  })
}
