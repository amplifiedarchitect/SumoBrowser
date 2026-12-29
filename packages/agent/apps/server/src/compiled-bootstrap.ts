import { runBunRole } from './lib/agents/host-acp/bun-role'
import { installNativeAddonGuard } from './lib/native-addon-guard'

// The Bun this code was built and tested with (build-server-tools/src/compile.ts).
declare const __SUMO_RUNTIME__: string

// An update runs on the installed program's Bun. The feed says which one it needs, so the browser
// waits; this holds whatever the feed says.
if (Bun.semver.order(Bun.version, __SUMO_RUNTIME__) < 0) {
  console.error(
    `Needs Bun ${__SUMO_RUNTIME__}; this program has ${Bun.version}`,
  )
  process.exit(1)
}

if (!(await runBunRole(process.argv.slice(2)))) {
  installNativeAddonGuard()
  await import('./index')
}
