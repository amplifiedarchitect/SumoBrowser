import type { LlamaKeepAlive } from '@sumo/shared/schemas/llm'

/**
 * Sumo: Keep warm offers Session, Per turn and Always loaded. A value saved
 * by an older build maps onto them: 30 minutes / 1 hour = Session with that
 * many idle minutes, never = Per turn.
 */
export function keepWarmChoice<
  T extends { llamaKeepAlive: LlamaKeepAlive; llamaIdleMinutes: number },
>(settings: T): T {
  switch (settings.llamaKeepAlive) {
    case '30m':
      return { ...settings, llamaKeepAlive: 'session', llamaIdleMinutes: 30 }
    case '1h':
      return { ...settings, llamaKeepAlive: 'session', llamaIdleMinutes: 60 }
    case '0':
      return { ...settings, llamaKeepAlive: 'turn' }
    default:
      return settings
  }
}
