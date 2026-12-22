import type { ToolSet } from 'ai'
import { type ConfirmCommand, createBashTool } from './bash'
import { createEditTool } from './edit'
import { createFindTool } from './find'
import { createGrepTool } from './grep'
import { createLsTool } from './ls'
import { createOpenTool, type OpenFileInBrowser } from './open'
import { createReadTool, type ReadToolOptions } from './read'
import { createWriteTool } from './write'

export interface FilesystemToolSetOptions {
  read?: ReadToolOptions
  /** Sumo: the user's OK for each shell command. */
  confirmCommand?: ConfirmCommand
  /** Sumo: opens a working-folder file in a browser tab. */
  openFile?: OpenFileInBrowser
}

export function buildFilesystemToolSet(
  cwd: string,
  options: FilesystemToolSetOptions = {},
): ToolSet {
  return {
    filesystem_read: createReadTool(cwd, options.read),
    filesystem_write: createWriteTool(cwd),
    filesystem_edit: createEditTool(cwd),
    filesystem_bash: createBashTool(cwd, options.confirmCommand),
    filesystem_grep: createGrepTool(cwd),
    filesystem_find: createFindTool(cwd),
    filesystem_ls: createLsTool(cwd),
    ...(options.openFile
      ? { filesystem_open: createOpenTool(cwd, options.openFile) }
      : {}),
  }
}
