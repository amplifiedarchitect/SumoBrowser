import { runBunRole } from './lib/agents/host-acp/bun-role'
import { installNativeAddonGuard } from './lib/native-addon-guard'

if (!(await runBunRole(process.argv.slice(2)))) {
  installNativeAddonGuard()
  await import('./index')
}
