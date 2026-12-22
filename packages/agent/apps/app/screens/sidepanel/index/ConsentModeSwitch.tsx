/**
 * Sumo: the Manual / Auto / Social media switch, kept in Advanced settings storage (one
 * setting for the whole browser; new installs start on Manual). A flip also
 * tells the server for the open conversation, so a run going now takes it
 * from its next step; the next message carries it anyway.
 */
import type { FC } from 'react'
import { useAdvancedSettings } from '@/lib/advanced-settings/advancedSettingsStorage'
import { setConsentMode } from '@/modules/chat/consent.api'
import { ConsentModeMenu } from './ConsentModeMenu'

export const ConsentModeSwitch: FC<{ conversationId?: string }> = ({
  conversationId,
}) => {
  const { settings, update } = useAdvancedSettings()
  return (
    <ConsentModeMenu
      mode={settings.consentMode}
      onChange={(mode) => {
        void update({ consentMode: mode })
        if (conversationId)
          void setConsentMode(conversationId, mode).catch(() => false)
      }}
    />
  )
}
