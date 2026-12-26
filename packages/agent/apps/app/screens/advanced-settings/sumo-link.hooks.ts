import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import {
  getLinkControl,
  type LinkDevice,
  type LinkLinked,
  type LinkPairing,
  type LinkStatus,
  linkControl,
} from '@/lib/sumo/link'
import { SUMO_PREFS } from '@/lib/sumo/prefs'
import { syncLinkProvider } from '@/modules/llm-providers/link-provider'
import { readStartBlocked } from './sumo-link.helpers'
import { serveComputerSync } from './sumo-sync.hooks'

const ENABLED_KEY = ['sumo-link-enabled'] as const
const TRAY_KEY = ['sumo-link-tray-on-close'] as const
const START_KEY = ['sumo-link-start-at-login'] as const
const START_BLOCKED_KEY = ['sumo-link-start-blocked'] as const
const CONTROL_KEY = ['sumo-link-control'] as const
const STATUS_KEY = ['sumo-link-status'] as const
const DEVICES_KEY = ['sumo-link-devices'] as const

/** The global switch: Local State sumo.link.enabled, off by default. */
export function useLinkEnabled() {
  return useQuery({
    queryKey: ENABLED_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(SUMO_PREFS.LINK_ENABLED)
      return pref?.value === true
    },
  })
}

export function useSetLinkEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.LINK_ENABLED,
        enabled,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return enabled
    },
    onSuccess: (enabled) => {
      queryClient.setQueryData(ENABLED_KEY, enabled)
      queryClient.invalidateQueries({ queryKey: CONTROL_KEY })
    },
  })
}

/** Keep Sumo running in the tray when closed: Local State sumo.link.tray_on_close, on by default. */
export function useLinkTrayOnClose() {
  return useQuery({
    queryKey: TRAY_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(SUMO_PREFS.LINK_TRAY_ON_CLOSE)
      return pref?.value !== false
    },
  })
}

export function useSetLinkTrayOnClose() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (on: boolean) => {
      const adapter = getSumoAdapter()
      const ok = await adapter.setPref(SUMO_PREFS.LINK_TRAY_ON_CLOSE, on)
      if (!ok) throw new Error('the browser rejected the change')
      // Turned back on: the notice explains the tray again at the next close.
      if (on) await adapter.setPref(SUMO_PREFS.LINK_TRAY_NOTICE, true)
      return on
    },
    onSuccess: (on) => queryClient.setQueryData(TRAY_KEY, on),
  })
}

/** Start Sumo with the computer, into the tray: Local State sumo.link.start_at_login, on by default. */
export function useLinkStartAtLogin() {
  return useQuery({
    queryKey: START_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(
        SUMO_PREFS.LINK_START_AT_LOGIN,
      )
      return pref?.value !== false
    },
  })
}

export function useSetLinkStartAtLogin() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (on: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.LINK_START_AT_LOGIN,
        on,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return on
    },
    onSuccess: (on) => {
      queryClient.setQueryData(START_KEY, on)
      queryClient.invalidateQueries({ queryKey: START_BLOCKED_KEY })
    },
  })
}

/** Whether Windows keeps the start above off (a Store install); asked again when the user comes back. */
export function useLinkStartBlocked() {
  const queryClient = useQueryClient()
  const blocked = useQuery({
    queryKey: START_BLOCKED_KEY,
    queryFn: () => {
      const adapter = getSumoAdapter()
      const name = SUMO_PREFS.LINK_START_BLOCKED
      return readStartBlocked({
        get: async () => (await adapter.getPref(name))?.value,
        clear: () => adapter.setPref(name, false),
      })
    },
    refetchInterval: (q) => (q.state.data ? false : 2000),
  })
  useEffect(() => {
    if (!blocked.data) return
    const ask = () =>
      queryClient.invalidateQueries({ queryKey: START_BLOCKED_KEY })
    window.addEventListener('focus', ask)
    return () => window.removeEventListener('focus', ask)
  }, [blocked.data, queryClient])
  return blocked
}

/** Whether the browser has published sumo-link's control API (it runs). */
export function useLinkRunning(enabled: boolean) {
  return useQuery({
    queryKey: CONTROL_KEY,
    queryFn: async () => (await getLinkControl()) !== null,
    enabled,
    refetchInterval: (q) => (enabled && !q.state.data ? 1000 : false),
  })
}

export function useLinkStatus(running: boolean) {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => linkControl<LinkStatus>('status'),
    enabled: running,
    refetchInterval: 2000,
  })
}

export function useLinkDevices(running: boolean) {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: () => linkControl<LinkDevice[]>('devices'),
    enabled: running,
    refetchInterval: 5000,
  })
}

export function usePairStart() {
  return useMutation({
    mutationFn: () =>
      linkControl<LinkPairing>('pair/start', { method: 'POST' }),
  })
}

/** The pairing's code: the computer serves the QR's whole text once, at the code's own address. */
export function usePairCode() {
  return useMutation({
    mutationFn: (text: string) =>
      linkControl<{ code: string; expires: string }>('pair/code', {
        method: 'POST',
        body: { text },
      }),
  })
}

/** A code for another computer: its own pairing, which gives the assistant only. */
export function useComputerCode() {
  return useMutation({
    mutationFn: async () => {
      const { payload } = await linkControl<LinkPairing>('pair/start', {
        method: 'POST',
        body: { kind: 'computer' },
      })
      const code = await linkControl<{ code: string; expires: string }>(
        'pair/code',
        { method: 'POST', body: { text: payload } },
      )
      return { ...code, payload }
    },
  })
}

/** Close: the pairing and its code stop working now, not at their expiry (a used one is a 404: fine). */
export function usePairCancel() {
  return useMutation({
    mutationFn: (text: string) =>
      linkControl<{ cancelled: boolean }>('pair/cancel', {
        method: 'POST',
        body: { text },
      }),
  })
}

const LINKED_KEY = ['sumo-link-linked'] as const

/** This computer linked to another one (Enter code). */
export function useLinked(running: boolean) {
  return useQuery({
    queryKey: LINKED_KEY,
    queryFn: () => linkControl<LinkLinked>('linked'),
    enabled: running,
    refetchInterval: 5000,
  })
}

const ASSISTANT_KEY = ['sumo-link-assistant'] as const

/** What the other computer's assistant says now; the SumoLink provider follows it. */
export function useLinkAssistant(reachable: boolean) {
  return useQuery({
    queryKey: ASSISTANT_KEY,
    queryFn: () => syncLinkProvider({ ask: true }),
    enabled: reachable,
    refetchInterval: 15_000,
  })
}

/**
 * Links this computer to the one showing the code (Tor: up to a few minutes),
 * and gives what that one's assistant says: SumoLink is a provider here then.
 */
export function useLinkByCode() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (code: string) => {
      await linkControl<{ linked: boolean }>('linked', {
        method: 'POST',
        body: { code },
      })
      const assistant = await syncLinkProvider({ ask: true }).catch(() => null)
      queryClient.setQueryData(ASSISTANT_KEY, assistant)
      return assistant
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: LINKED_KEY })
      queryClient.invalidateQueries({ queryKey: STATUS_KEY })
    },
  })
}

export function useUnlink() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await linkControl('linked', { method: 'DELETE' })
      // The provider goes with the link; if not now, the background removes it.
      await syncLinkProvider().catch(() => null)
    },
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ASSISTANT_KEY })
      queryClient.invalidateQueries({ queryKey: LINKED_KEY })
      queryClient.invalidateQueries({ queryKey: STATUS_KEY })
    },
  })
}

export function useRemoveDevice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      linkControl(`devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: DEVICES_KEY }),
  })
}

/** Approves the sync a linked computer asked for, or turns it off. */
export function useApproveDeviceSync() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, approved }: { id: string; approved: boolean }) => {
      if (approved) await serveComputerSync()
      return linkControl(`devices/${encodeURIComponent(id)}/sync`, {
        method: 'POST',
        body: { approved },
      })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: DEVICES_KEY }),
  })
}

export function useResetAddress() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      linkControl<{ onion: string }>('reset-address', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  })
}

/** The model a phone uses: one of the user's local servers, or none (""). */
export function useSetAiTarget() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (url: string) =>
      linkControl<{ ai_target: string }>('ai-target', {
        method: 'POST',
        body: { url },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  })
}
