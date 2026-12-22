const NATIVE_ADDON_DISABLED_MESSAGE =
  'Sumo server disables native addon loading in compiled production builds'

interface GuardedProcess extends NodeJS.Process {
  __sumoNativeAddonGuardInstalled?: boolean
}

/** Blocks native addons before Bun can extract bundled `.node` files. */
export function installNativeAddonGuard(): void {
  const guardedProcess = process as GuardedProcess
  if (guardedProcess.__sumoNativeAddonGuardInstalled) return

  const guard: NodeJS.Process['dlopen'] = () => {
    throw new Error(NATIVE_ADDON_DISABLED_MESSAGE)
  }

  process.dlopen = guard
  guardedProcess.__sumoNativeAddonGuardInstalled = true
}
