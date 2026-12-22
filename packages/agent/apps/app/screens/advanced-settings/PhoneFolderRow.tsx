/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: the folder a paired phone's chats work in, set here on
 * the PC (a phone never names one). Off by default; a thread's own folder
 * still wins.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FC } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { getAgentServerUrl } from '@/lib/sumo/helpers'

export interface PhoneFolderSetting {
  enabled: boolean
  path: string | null
}

const KEY = ['sumo-phone-folder'] as const

async function call(init?: RequestInit): Promise<PhoneFolderSetting> {
  const res = await fetch(`${await getAgentServerUrl()}/phone-folder`, init)
  const body = (await res.json().catch(() => ({}))) as
    | PhoneFolderSetting
    | { error?: string }
  if (!res.ok) {
    throw new Error(
      ('error' in body && body.error) || `Sumo returned error ${res.status}`,
    )
  }
  return body as PhoneFolderSetting
}

export function usePhoneFolder() {
  return useQuery({ queryKey: KEY, queryFn: () => call() })
}

export function useSetPhoneFolder() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (setting: PhoneFolderSetting) =>
      call({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(setting),
      }),
    onSuccess: (setting) => queryClient.setQueryData(KEY, setting),
  })
}

export const PhoneFolderRow: FC = () => {
  const folder = usePhoneFolder()
  const setFolder = useSetPhoneFolder()
  const value = folder.data ?? { enabled: false, path: null }
  const busy = folder.isLoading || setFolder.isPending

  const save = (next: PhoneFolderSetting) =>
    setFolder.mutate(next, {
      onError: (error) =>
        toast.error(`Phone folder setting failed: ${error.message}`),
    })

  const choose = async (enabled: boolean) => {
    const picked = await getSumoAdapter().choosePath({ type: 'folder' })
    if (picked) save({ enabled, path: picked.path })
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-0.5">
          <Label htmlFor="sumo-phone-folder-switch">
            Folder for phone chats
          </Label>
          <p className="text-muted-foreground text-xs">
            Chats started on your phone can read and create files in this
            folder, with no action needed on this computer. Chats that already
            have a folder keep it.
          </p>
        </div>
        <Switch
          id="sumo-phone-folder-switch"
          checked={value.enabled}
          disabled={busy}
          onCheckedChange={(checked) =>
            checked && !value.path
              ? choose(true)
              : save({ enabled: checked, path: value.path })
          }
        />
      </div>
      {value.path && (
        <div className="flex items-center justify-between gap-4">
          <p
            className="truncate text-muted-foreground text-xs"
            data-testid="sumo-phone-folder-path"
            title={value.path}
          >
            {value.path}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => choose(value.enabled)}
          >
            Change folder
          </Button>
        </div>
      )}
    </div>
  )
}
