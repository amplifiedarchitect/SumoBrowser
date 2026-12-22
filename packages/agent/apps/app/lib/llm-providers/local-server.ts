/** Sumo: provider types that run on the user's own model server, which loads and unloads models. */
const LOCAL_SERVER_TYPES: ReadonlySet<string> = new Set([
  'llama-cpp',
  'strata',
  'sumo-run',
  'ollama',
  'lmstudio',
])

export function isLocalServerType(type: string | undefined): boolean {
  return type !== undefined && LOCAL_SERVER_TYPES.has(type)
}

/** Sumo: provider types whose model manager follows Keep Warm (llama.cpp, Strata, SumoServe). */
export function isKeepWarmType(type: string | undefined): boolean {
  return type === 'llama-cpp' || type === 'strata' || type === 'sumo-run'
}
