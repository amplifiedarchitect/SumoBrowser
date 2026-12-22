import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** The agent workspace root (packages/build-server-tools/src -> ../../..). */
export const PROJECT_ROOT = resolve(import.meta.dir, '../../..')

/**
 * Sumo: Bun inlines a bundled CommonJS module's `__dirname` as an absolute
 * path on the build machine (pino and thread-stream use it to find their
 * workers). Rewrite those paths relative to the project so no build-machine
 * path ships in a binary. The workers can't load from a compiled binary
 * either way, so behavior is unchanged.
 */
export function stripBuildPaths(
  dir: string,
  root: string = PROJECT_ROOT,
): number {
  let changed = 0
  for (const name of readdirSync(dir, { recursive: true }) as string[]) {
    const file = join(dir, name)
    if (!name.endsWith('.js') || !statSync(file).isFile()) continue
    const text = readFileSync(file, 'utf8')
    const fixed = text.split(`${root}/`).join('./').split(root).join('.')
    if (fixed !== text) {
      writeFileSync(file, fixed)
      changed++
    }
  }
  return changed
}
