import { QRCodeSVG } from '@rc-component/qrcode'
import { type FC, useState } from 'react'
import { Button } from '@/components/ui/button'

/**
 * Where a phone gets Sumo. The site forwards it (site.json): the APK of the
 * newest GitHub release, then Google Play once it approves Sumo. So this
 * address never changes in the browser.
 */
export const SUMO_ANDROID_URL =
  'https://amplifiedarchitect.com/sumo/get/android'

/** "Get for Android": a QR code the phone's camera opens, shown while no phone is paired. */
export const GetForAndroid: FC<{ linkOn: boolean }> = ({ linkOn }) => {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Get for Android
      </Button>
    )
  }
  return (
    <div className="flex items-start gap-4 rounded-lg border border-border p-4">
      <div className="rounded-md bg-white p-2">
        <QRCodeSVG
          value={SUMO_ANDROID_URL}
          size={168}
          level="M"
          data-testid="get-for-android-qr"
        />
      </div>
      <div className="space-y-2 text-sm">
        <p>Scan to download Sumo.</p>
        <p className="font-medium">
          {linkOn
            ? 'This code only downloads Sumo. To connect your phone, select Pair device.'
            : 'This code only downloads Sumo. To connect your phone, turn on SumoLink, then select Pair device.'}
        </p>
        <p className="text-muted-foreground text-xs">
          Or open{' '}
          <a
            className="text-[var(--accent-blue)] hover:underline"
            href={SUMO_ANDROID_URL}
            target="_blank"
            rel="noreferrer"
          >
            {SUMO_ANDROID_URL.replace('https://', '')}
          </a>{' '}
          on your phone.
        </p>
        <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
          Done
        </Button>
      </div>
    </div>
  )
}
