import {
  type BuildProductDescriptor,
  wasmBinaryPlugin,
} from '@sumo/build-server-tools'

export const SERVER_BUNDLE_ENTRYPOINT = 'apps/server/src/compiled-bootstrap.ts'
const SERVER_PROGRAM = 'apps/server/src/program.ts'

// Sumo: no analytics. Error reporting is opt-in: no key is required to build,
// CI builds get no placeholder key, and an unset SENTRY_DSN is baked in as ""
// so the binary cannot pick one up from its runtime environment.
const TELEMETRY_VARS = ['SENTRY_DSN'] as const
const INLINED_ENV_VARS = [...TELEMETRY_VARS, 'NODE_ENV', 'LOG_LEVEL'] as const
const CI_INLINE_ENV_DEFAULTS = {
  LOG_LEVEL: 'info',
}
const TELEMETRY_OFF = Object.fromEntries(TELEMETRY_VARS.map((key) => [key, '']))

export const sumoServerBuildProduct: BuildProductDescriptor = {
  label: 'Sumo server',
  packageDir: 'apps/server',
  entrypoint: SERVER_BUNDLE_ENTRYPOINT,
  program: SERVER_PROGRAM,
  distRoot: 'dist/prod/server',
  rawBinaryBaseName: 'sumo-server',
  stagedBinaryBaseName: 'sumo_server',
  archiveBaseName: 'sumo-server-resources',
  defaultManifestPath: 'scripts/build/config/server-prod-resources.json',
  env: {
    requiredInlineEnvKeys: [],
    inlineEnvKeys: INLINED_ENV_VARS,
    ciInlineEnvDefaults: CI_INLINE_ENV_DEFAULTS,
    inlineEnvFallbacks: TELEMETRY_OFF,
    // A stray NODE_ENV=development from the build shell would select pino's
    // worker-thread transport, which cannot load in a compiled binary.
    inlineEnvOverrides: { NODE_ENV: 'production' },
    defaultR2UploadPrefix: 'artifacts/server',
    defaultR2DownloadPrefix: 'artifacts/vendor',
  },
  bundle: {
    external: ['node-pty'],
    plugins: [wasmBinaryPlugin()],
  },
}
