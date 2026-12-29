import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { runCommand } from './command'
import { thirdPartyLicenses } from './licenses'
import { log } from './log'
import { stripBuildPaths } from './strip-build-paths'
import type {
  BuildProductDescriptor,
  BuildTarget,
  CompiledServerBinary,
  ResourceBuildProductDescriptor,
} from './types'

function tmpRoot(product: ResourceBuildProductDescriptor): string {
  return join(product.distRoot, '.tmp')
}

function bundleDir(product: BuildProductDescriptor): string {
  return join(tmpRoot(product), 'bundle')
}

function binariesDir(product: BuildProductDescriptor): string {
  return join(tmpRoot(product), 'binaries')
}

function bundledEntrypoint(product: BuildProductDescriptor): string {
  const sourceBaseName = basename(product.entrypoint)
  const extension = extname(sourceBaseName)
  return join(
    bundleDir(product),
    `${sourceBaseName.slice(0, -extension.length)}.js`,
  )
}

/** Sumo's own code, as the program embeds it. */
function codePath(product: BuildProductDescriptor): string {
  return join(tmpRoot(product), 'server.code')
}

/** The same code packed: all an update holds of the program. */
export function packedCodePath(
  product: ResourceBuildProductDescriptor,
): string {
  return join(tmpRoot(product), 'server.code.gz')
}

export function compiledBinaryPath(
  product: BuildProductDescriptor,
  target: BuildTarget,
): string {
  return join(
    binariesDir(product),
    `${product.rawBinaryBaseName}-${target.id}${target.os === 'windows' ? '.exe' : ''}`,
  )
}

async function bundleProduct(
  product: BuildProductDescriptor,
  envVars: Record<string, string>,
  version: string,
): Promise<void> {
  rmSync(bundleDir(product), { recursive: true, force: true })
  mkdirSync(bundleDir(product), { recursive: true })

  const result = await Bun.build({
    entrypoints: [product.entrypoint],
    outdir: bundleDir(product),
    target: 'bun',
    minify: true,
    define: {
      ...Object.fromEntries(
        Object.entries(envVars).map(([key, value]) => [
          `process.env.${key}`,
          JSON.stringify(value),
        ]),
      ),
      __SUMO_VERSION__: JSON.stringify(version),
      __SUMO_RUNTIME__: JSON.stringify(Bun.version),
    },
    external: [...(product.bundle?.external ?? [])],
    plugins: product.bundle?.plugins ?? [],
    metafile: true,
  })

  if (!result.success) {
    const error = result.logs.map((entry) => String(entry)).join('\n')
    throw new Error(`Failed to bundle ${product.label}:\n${error}`)
  }
  stripBuildPaths(bundleDir(product))
  const code = readFileSync(bundledEntrypoint(product))
  writeFileSync(codePath(product), code)
  writeFileSync(packedCodePath(product), gzipSync(code, { level: 9 }))
  writeFileSync(join(tmpRoot(product), 'bun_version.txt'), Bun.version)
  writeFileSync(
    join(tmpRoot(product), 'THIRD_PARTY_LICENSES.txt'),
    await thirdPartyLicenses(
      Object.keys(result.metafile?.inputs ?? {}),
      process.cwd(),
    ),
  )
}

/** The program: its small start (program.ts) compiled into Bun, and Sumo's code embedded as it is, a file. */
export function compileArgs(
  program: string,
  code: string,
  outfile: string,
  target: BuildTarget,
): string[] {
  return [
    'build',
    '--compile',
    '--minify',
    '--loader',
    '.code:file',
    program,
    code,
    '--outfile',
    outfile,
    `--target=${target.bunTarget}`,
  ]
}

async function compileTarget(
  product: BuildProductDescriptor,
  target: BuildTarget,
  env: NodeJS.ProcessEnv,
  ci: boolean,
): Promise<string> {
  const binaryPath = compiledBinaryPath(product, target)
  const args = compileArgs(
    product.program,
    codePath(product),
    binaryPath,
    target,
  )
  await runCommand('bun', args, env)
  await adHocSignMacBinary(target, binaryPath, env)

  if (target.os === 'windows') {
    if (ci) {
      log.warn('Skipping Windows exe metadata patching in CI mode')
    } else {
      await runCommand(
        'bun',
        ['scripts/patch-windows-exe.ts', binaryPath],
        process.env,
      )
    }
  }

  return binaryPath
}

/** Keeps local macOS artifacts valid until release signing replaces the ad-hoc signature. */
async function adHocSignMacBinary(
  target: BuildTarget,
  binaryPath: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  if (target.os !== 'macos') return
  if (process.platform !== 'darwin') {
    log.warn(`Skipping ad-hoc signing for ${target.id} outside macOS`)
    return
  }

  await runCommand(
    'codesign',
    ['--force', '--sign', '-', '--timestamp=none', binaryPath],
    env,
  )
}

/** Bundles once, then makes the program with that bundle for each requested target. */
export async function compileProductBinaries(
  product: BuildProductDescriptor,
  targets: BuildTarget[],
  envVars: Record<string, string>,
  processEnv: NodeJS.ProcessEnv,
  version: string,
  options?: { ci?: boolean },
): Promise<CompiledServerBinary[]> {
  const ci = options?.ci ?? false
  rmSync(tmpRoot(product), { recursive: true, force: true })
  mkdirSync(binariesDir(product), { recursive: true })
  await bundleProduct(product, envVars, version)

  const compiled: CompiledServerBinary[] = []
  try {
    for (const target of targets) {
      const binaryPath = await compileTarget(product, target, processEnv, ci)
      compiled.push({ target, binaryPath })
    }
  } finally {
    rmSync(bundleDir(product), { recursive: true, force: true })
  }

  return compiled
}
