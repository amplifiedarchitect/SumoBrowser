import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ResolvedConfig } from 'wxt'
import { thirdPartyLicenses } from '../../../../packages/build-server-tools/src/licenses'

/**
 * Lists the npm packages of every bundle WXT makes and writes their licenses beside the
 * extension's folder, for Sumo's license page.
 */
export function licenseList() {
  const files = new Set<string>()
  return {
    collect: () => ({
      name: 'sumo-license-list',
      apply: 'build' as const,
      buildEnd(this: { getModuleIds(): Iterable<string> }) {
        for (const id of this.getModuleIds()) files.add(id.replace(/^\0/, ''))
      },
    }),
    write: async (config: Pick<ResolvedConfig, 'root' | 'outBaseDir'>) =>
      writeFile(
        join(config.outBaseDir, 'THIRD_PARTY_LICENSES.txt'),
        await thirdPartyLicenses([...files], config.root),
      ),
  }
}
