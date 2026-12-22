import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import type { FC } from 'react'
import { toast } from 'sonner'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { SUMO_PREFS } from '@/lib/sumo/prefs'
import { SettingsCard } from './SettingsCard'

const WHATS_NEW_QUERY_KEY = ['sumo-whats-new'] as const

/** Sumo's What's New switch: a Local State pref, on by default. */
export function useWhatsNewEnabled() {
  return useQuery({
    queryKey: WHATS_NEW_QUERY_KEY,
    queryFn: async (): Promise<boolean> => {
      const pref = await getSumoAdapter().getPref(SUMO_PREFS.WHATS_NEW_ENABLED)
      // The browser registers the pref with default true.
      return pref?.value !== false
    },
  })
}

export function useSetWhatsNewEnabled() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (enabled: boolean) => {
      const ok = await getSumoAdapter().setPref(
        SUMO_PREFS.WHATS_NEW_ENABLED,
        enabled,
      )
      if (!ok) throw new Error('the browser rejected the change')
      return enabled
    },
    onSuccess: (enabled) =>
      queryClient.setQueryData(WHATS_NEW_QUERY_KEY, enabled),
  })
}

export const WhatsNewCard: FC = () => {
  const enabled = useWhatsNewEnabled()
  const setEnabled = useSetWhatsNewEnabled()
  return (
    <SettingsCard
      icon={<Sparkles className="size-4" />}
      title="What's new"
      description="Release notes for each Sumo feature update."
    >
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor="whats-new-enabled">
            Show what&apos;s new after an update
          </Label>
          <p className="text-muted-foreground text-xs">
            After a feature update, Sumo opens one tab with a summary of the
            changes. Security updates never open it. The page is built into Sumo
            and loads nothing from the internet.
          </p>
        </div>
        <Switch
          id="whats-new-enabled"
          checked={enabled.data ?? true}
          disabled={enabled.isLoading || setEnabled.isPending}
          onCheckedChange={(checked) =>
            setEnabled.mutate(checked, {
              onError: (error) =>
                toast.error(`What's new setting failed: ${error.message}`),
            })
          }
        />
      </div>
    </SettingsCard>
  )
}
