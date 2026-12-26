import { useEffect, useState } from 'react'
import { importHintDismissedAtStorage } from '@/lib/onboarding/onboardingStorage'
import { getSumoAdapter } from '@/lib/sumo/adapter'
import { resolveImportHint } from './import-hint.helpers'

/** Delays the import prompt on home visits; a Sumo that syncs never shows it. */
export function useShowImportHint(): boolean {
  const [show, setShow] = useState(false)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function resolve() {
      const eligible = await resolveImportHint({
        dismissedAt: () => importHintDismissedAtStorage.getValue(),
        dismiss: (at) => importHintDismissedAtStorage.setValue(at),
        syncStatus: () => getSumoAdapter().getSyncStatus(),
      })
      if (cancelled) return

      if (eligible) {
        timer = setTimeout(() => {
          if (!cancelled) setShow(true)
        }, 2000)
      }
    }

    resolve()
    return () => {
      // Home can unmount before storage resolves or the display delay expires.
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  return show
}
