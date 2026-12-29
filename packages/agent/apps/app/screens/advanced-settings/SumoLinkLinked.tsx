import { Loader2, Pencil } from 'lucide-react'
import { type FC, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { type LinkedComputer, linkedName } from '@/lib/sumo/link'
import { cn } from '@/lib/utils'
import { describeLinked, linkedToast } from './sumo-link.helpers'
import {
  useLinkAssistant,
  useLinkByCode,
  useNameLinked,
  useUnlink,
} from './sumo-link.hooks'

/** Enter code: links this computer to another one with the code that one shows. */
export const LinkBox: FC<{ isFirst: boolean; onDone: () => void }> = ({
  isFirst,
  onDone,
}) => {
  const [code, setCode] = useState('')
  const link = useLinkByCode()
  const submit = () =>
    link.mutate(code.trim(), {
      onSuccess: (assistant) => {
        toast.success(linkedToast(assistant, isFirst))
        onDone()
      },
      onError: (error) => toast.error(`Link failed: ${error.message}`),
    })
  return (
    <div className="space-y-4 rounded-lg border border-border p-4">
      <div className="space-y-2 text-sm">
        <p>
          Type the code the other computer shows. This computer then uses its
          assistant, and pairs no devices of its own.
        </p>
        <div className="flex items-center gap-2">
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && code.trim() && !link.isPending) submit()
            }}
            placeholder="K7QM-2XPD-9RTA"
            aria-label="Code"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            disabled={link.isPending}
            className="h-8 max-w-[220px] font-mono uppercase"
            data-testid="sumo-link-enter-code"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!code.trim() || link.isPending}
            onClick={submit}
          >
            {link.isPending && <Loader2 className="size-3.5 animate-spin" />}
            Link
          </Button>
        </div>
        {link.isPending && (
          <p className="text-muted-foreground text-xs">
            Finding the other computer over Tor. This can take a minute.
          </p>
        )}
      </div>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  )
}

/** A linked computer: its name, what its assistant says, and Unlink. */
export const LinkedRow: FC<{ computer: LinkedComputer }> = ({ computer }) => {
  const unlink = useUnlink()
  const rename = useNameLinked()
  const [name, setName] = useState<string | null>(null)
  const assistant = useLinkAssistant(computer)
  const line = describeLinked(computer, assistant.data)
  const save = () =>
    rename.mutate(
      { id: computer.id, name: (name ?? '').trim() },
      {
        onSuccess: () => setName(null),
        onError: (error) => toast.error(`Rename failed: ${error.message}`),
      },
    )
  return (
    <div
      className="flex items-center justify-between gap-4"
      data-testid={`sumo-link-computer-${computer.id}`}
    >
      <div className="min-w-0 space-y-0.5">
        {name === null ? (
          <div className="flex items-center gap-1">
            <p className="truncate font-medium text-sm">
              {linkedName(computer)}
            </p>
            {!computer.is_only && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={`Rename ${linkedName(computer)}`}
                onClick={() => setName(linkedName(computer))}
              >
                <Pencil className="size-3.5" />
              </Button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !rename.isPending) save()
                if (e.key === 'Escape') setName(null)
              }}
              aria-label="Computer name"
              autoFocus
              maxLength={64}
              className="h-8 max-w-[220px]"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={rename.isPending}
              onClick={save}
            >
              Save
            </Button>
          </div>
        )}
        <p
          className={cn(
            'flex items-center gap-2 text-sm',
            line.tone === 'ok' && 'text-green-600 dark:text-green-400',
            line.tone !== 'ok' && 'text-muted-foreground',
          )}
          data-testid="sumo-link-linked"
        >
          {line.tone === 'wait' && (
            <Loader2 className="size-3.5 animate-spin" />
          )}
          {line.text}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={unlink.isPending}
        onClick={() =>
          unlink.mutate(computer, {
            onError: (error) => toast.error(`Unlink failed: ${error.message}`),
          })
        }
      >
        Unlink
      </Button>
    </div>
  )
}
