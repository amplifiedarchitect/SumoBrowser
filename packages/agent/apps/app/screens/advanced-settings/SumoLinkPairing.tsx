import { QRCodeSVG } from '@rc-component/qrcode'
import { type FC, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { LinkPairing } from '@/lib/sumo/link'
import { timeLeft } from './sumo-link.helpers'
import { useComputerCode, usePairCancel, usePairCode } from './sumo-link.hooks'
import { pairingPayload } from './sumo-sync.helpers'

/**
 * The pairing box: a QR for a phone, or a code to type, for a phone with no
 * camera or for another computer. A computer's code is a pairing of its own,
 * which gives the assistant only.
 */
export const PairingBox: FC<{
  pairing: LinkPairing
  /** this computer's sync key, for a phone; "" while sync is off */
  seed: string
  onDone: () => void
}> = ({ pairing, seed, onDone }) => {
  const [now, setNow] = useState(Date.now())
  const [shown, setShown] = useState<'qr' | 'phone' | 'computer'>('qr')
  const phoneCode = usePairCode()
  const computerCode = useComputerCode()
  const pairCancel = usePairCancel()
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const text = pairingPayload(pairing.payload, seed)
  const code =
    shown === 'phone'
      ? phoneCode.data?.code
      : shown === 'computer'
        ? computerCode.data?.code
        : undefined
  const left = timeLeft(
    (shown === 'computer' && computerCode.data?.expires) || pairing.expires,
    now,
  )
  const onError = (error: Error) => toast.error(`Code failed: ${error.message}`)
  const showPhone = () =>
    phoneCode.data
      ? setShown('phone')
      : phoneCode.mutate(text, { onSuccess: () => setShown('phone'), onError })
  const showComputer = () =>
    computerCode.data
      ? setShown('computer')
      : computerCode.mutate(undefined, {
          onSuccess: () => setShown('computer'),
          onError,
        })
  const busy = phoneCode.isPending || computerCode.isPending
  return (
    <div className="space-y-4 rounded-lg border border-border p-4">
      <div className="flex items-start gap-4">
        {code ? (
          <div
            className="flex size-[184px] shrink-0 select-all items-center justify-center rounded-md border border-border font-mono font-semibold text-lg tracking-wide"
            data-testid="sumo-link-code"
          >
            {code}
          </div>
        ) : (
          <div className="rounded-md bg-white p-2">
            <QRCodeSVG
              value={text}
              size={168}
              level="M"
              data-testid="sumo-link-qr"
            />
          </div>
        )}
        <div className="space-y-2 text-sm">
          {shown === 'computer' ? (
            <p>
              On the other computer, turn on SumoLink, choose Enter code and
              type this. It can then use this computer's assistant.
            </p>
          ) : (
            <>
              <p>Scan this with Sumo on your Android device.</p>
              <p>No camera, or linking another computer? Use a code instead.</p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {shown !== 'qr' && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setShown('qr')}
              >
                Show QR code
              </Button>
            )}
            {shown !== 'phone' && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={showPhone}
                data-testid="sumo-link-phone-code"
              >
                Code for a phone
              </Button>
            )}
            {shown !== 'computer' && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={showComputer}
                data-testid="sumo-link-computer-code"
              >
                Code for a computer
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            Expires in 10 minutes ({left}). Don't save or share it as it lets
            anyone use this computer's Sumo Assistant.
          </p>
        </div>
      </div>
      <div className="flex justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            pairCancel.mutate(pairing.payload)
            if (computerCode.data) pairCancel.mutate(computerCode.data.payload)
            onDone()
          }}
        >
          Close
        </Button>
      </div>
    </div>
  )
}
