import type { FC } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import type { LinkDevice } from '@/lib/sumo/link'
import { describeLinkDevice } from './sumo-link.helpers'
import { useApproveDeviceSync, useRemoveDevice } from './sumo-link.hooks'

/** The paired phones and linked computers. A computer syncs only once it asked and was approved here. */
export const LinkDevices: FC<{
  devices: LinkDevice[]
  /** this computer has no assistant for its linked computers */
  noAssistant: boolean
}> = ({ devices, noAssistant }) => {
  const removeDevice = useRemoveDevice()
  const approveSync = useApproveDeviceSync()
  const setSync = (id: string, approved: boolean) =>
    approveSync.mutate(
      { id, approved },
      {
        onError: (error) =>
          toast.error(
            `${approved ? 'Approving sync' : 'Turning sync off'} failed: ${error.message}`,
          ),
      },
    )
  return (
    <div className="space-y-2">
      <Label>Paired devices</Label>
      {noAssistant && devices.some((d) => d.kind === 'computer') && (
        <p className="text-sm" data-testid="sumo-link-no-assistant">
          This computer has no assistant set up, so linked computers can't use
          one. Add a provider in AI &amp; Agents.
        </p>
      )}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {devices.map((d) => (
          <li
            key={d.id}
            className="flex items-center justify-between gap-4 px-3 py-2 text-sm"
            data-testid="sumo-link-device"
          >
            <div>
              <div>
                {d.name || (d.kind === 'computer' ? 'Computer' : 'Phone')}
              </div>
              <div className="text-muted-foreground text-xs">
                {describeLinkDevice(d)}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {d.sync && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={approveSync.isPending}
                  onClick={() => setSync(d.id, d.sync === 'asked')}
                >
                  {d.sync === 'asked' ? 'Approve sync' : 'Turn off sync'}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={removeDevice.isPending}
                onClick={() =>
                  removeDevice.mutate(d.id, {
                    onError: (error) =>
                      toast.error(`Remove failed: ${error.message}`),
                  })
                }
              >
                Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
