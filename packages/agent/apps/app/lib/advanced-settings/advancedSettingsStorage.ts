import {
  AGENT_LIMITS,
  LLAMA_KEEP_ALIVE_DEFAULTS,
} from '@sumo/shared/constants/limits'
import type { LlamaKeepAlive } from '@sumo/shared/schemas/llm'
import { storage } from '@wxt-dev/storage'
import { useEffect, useState } from 'react'
import { keepWarmChoice } from './keep-warm'

export type ConsentMode = 'manual' | 'auto' | 'social'

/** Sumo Advanced Settings: local preferences the upstream UI never exposed. */
export interface AdvancedSettings {
  /** llama.cpp keep-alive policy sent to the llama.cpp model manager. */
  llamaKeepAlive: LlamaKeepAlive
  /** Idle minutes before the model manager unloads (session policy only). */
  llamaIdleMinutes: number
  /** Max agent loop steps (tool round trips) per conversation. */
  maxSteps: number
  /**
   * Render local file paths in chat as links that open the file (on by default; the key is new so that an off value
   * saved under an earlier key does not hide the links).
   */
  fileLinks: boolean
  /** Sumo: under each reply, how much of the model's context the chat uses. */
  showLiveContext: boolean
  /** Sumo Nerd mode: every step, call, time and token of each run, open. */
  nerdMode: boolean
  /** Sumo: the user chose "Don't show again" on the slow-load tip in chat. */
  hideSlowLoadTip: boolean
  /**
   * Sumo: the chat's Manual / Auto switch, one for the whole browser. Manual
   * asks before it types or acts on a site; Auto runs without asking (the
   * server still asks for passwords, payments, downloads and commands).
   */
  consentMode: ConsentMode
}

const ADVANCED_SETTINGS_DEFAULTS: AdvancedSettings = {
  llamaKeepAlive: LLAMA_KEEP_ALIVE_DEFAULTS.POLICY,
  llamaIdleMinutes: LLAMA_KEEP_ALIVE_DEFAULTS.IDLE_MINUTES,
  maxSteps: AGENT_LIMITS.MAX_TURNS,
  fileLinks: true,
  showLiveContext: true,
  nerdMode: false,
  hideSlowLoadTip: false,
  consentMode: 'manual',
}

export const MAX_STEPS_BOUNDS = { min: 1, max: AGENT_LIMITS.MAX_TURNS } as const

const advancedSettingsStorage = storage.defineItem<AdvancedSettings>(
  'local:advancedSettings',
  { fallback: ADVANCED_SETTINGS_DEFAULTS },
)

function withDefaults(
  stored: Partial<AdvancedSettings> | null | undefined,
): AdvancedSettings {
  return keepWarmChoice({ ...ADVANCED_SETTINGS_DEFAULTS, ...stored })
}

export async function getAdvancedSettings(): Promise<AdvancedSettings> {
  return withDefaults(await advancedSettingsStorage.getValue())
}

async function updateAdvancedSettings(
  patch: Partial<AdvancedSettings>,
): Promise<AdvancedSettings> {
  const next = { ...(await getAdvancedSettings()), ...patch }
  await advancedSettingsStorage.setValue(next)
  return next
}

export function useAdvancedSettings() {
  const [settings, setSettings] = useState(ADVANCED_SETTINGS_DEFAULTS)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    getAdvancedSettings().then((value) => {
      setSettings(value)
      setIsLoading(false)
    })
    return advancedSettingsStorage.watch((value) =>
      setSettings(withDefaults(value)),
    )
  }, [])

  const update = async (patch: Partial<AdvancedSettings>) => {
    setSettings(await updateAdvancedSettings(patch))
  }

  return { settings, isLoading, update }
}
