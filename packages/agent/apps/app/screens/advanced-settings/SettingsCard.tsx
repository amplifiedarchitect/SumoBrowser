import type { FC, ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A card on the Advanced settings page (the browser links to its id with ?highlight=). */
export const SettingsCard: FC<{
  icon: ReactNode
  title: string
  description: string
  children: ReactNode
  id?: string
  highlighted?: boolean
}> = ({ icon, title, description, children, id, highlighted }) => (
  <div
    id={id}
    className={cn(
      'rounded-xl border border-border bg-card p-6 shadow-sm',
      highlighted && 'ring-2 ring-[var(--accent-blue)]',
    )}
  >
    <div className="mb-4 flex items-start gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-blue)]/10 text-[var(--accent-blue)]">
        {icon}
      </div>
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
    </div>
    {children}
  </div>
)
