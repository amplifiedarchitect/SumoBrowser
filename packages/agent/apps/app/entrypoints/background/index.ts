import { registerDiagnostics } from '@sumo/diagnostics/extension'
import { storage } from '@wxt-dev/storage'
import { checkAndShowChangelog } from '@/lib/changelog/changelog-notifier'
import { fetchMcpTools } from '@/lib/mcp/client'
import { isExtensionPage } from '@/lib/messaging/extension-page-sender'
import {
  MAX_SELECTED_TEXT_LENGTH,
  onRuntimeMessage,
  RuntimeMessageType,
} from '@/lib/messaging/runtime/runtimeMessages'
import { onServerMessage } from '@/lib/messaging/server/serverMessages'
import { onOpenSidePanelWithSearch } from '@/lib/messaging/sidepanel/openSidepanelWithSearch'
import { searchActionsStorage } from '@/lib/search-actions/searchActionsStorage'
import { setTabSelection } from '@/lib/selected-text/selectedTextStorage'
import { stopAgentStorage } from '@/lib/stop-agent/stop-agent-storage'
import { installAgentServerAuth } from '@/lib/sumo/agent-server-auth'
import { applyUpdatesWhenSafe } from '@/lib/sumo/apply-update'
import { Capabilities } from '@/lib/sumo/capabilities'
import { createConversationPanelBroker } from '@/lib/sumo/conversationPanelBroker.browser'
import { getAgentServerUrl, getMcpServerUrl } from '@/lib/sumo/helpers'
import {
  LINK_AGENT_ALARM,
  syncLinkAgentTarget,
} from '@/lib/sumo/link-agent-target'
import { joinApprovedSync } from '@/lib/sumo/link-sync'
import { mcpAuthorization, readMcpKey } from '@/lib/sumo/mcp-key'
import {
  initializeSidePanelOptions,
  openSidePanel,
  prepareTabSidePanel,
  toggleSidePanel,
} from '@/lib/sumo/toggleSidePanel'
import { syncLinkProvider } from '@/modules/llm-providers/link-provider'
import { scheduledJobRuns } from './scheduledJobRuns'

const RETIRED_STORAGE_KEYS = [
  // The unshipped Tool Approvals feature.
  'local:tool-approval-config',
  'local:pending-tool-approvals',
  'local:approval-responses',
  'local:tool-execution-log',
  // Mirrored the selected chat target, which the server now holds alone.
  'local:sidepanel-chat-target-selection',
] as const

/** Drops state belonging to features that no longer read it. */
const cleanupRetiredStorage = async () => {
  await storage.removeItems([...RETIRED_STORAGE_KEYS])
}

export default defineBackground(() => {
  // Content scripts run inside web pages' processes: none of them reads or
  // writes the assistant's settings (working folder, schedules, MCP servers).
  void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  // Every request to the agent server carries Sumo's launch key.
  installAgentServerAuth()
  // An agent update goes in once nothing is running (Chrome waits for an idle
  // background, and this one never idles).
  applyUpdatesWhenSafe()
  registerDiagnostics('sumo', getAgentServerUrl)
  // One background broker owns the long-lived server subscription and all
  // panel-routing effects; individual React panels can come and go freely.
  const conversationPanelBroker = createConversationPanelBroker()
  void conversationPanelBroker.start()

  // Registration never opens a panel. Per-tab URLs let panels opened by the
  // native Alt+A shortcut identify their owner without following tab switches.
  const preparePanel = (tabId: number) => {
    void prepareTabSidePanel(tabId).catch(() => undefined)
  }
  void initializeSidePanelOptions()
    .then(async () => {
      for (const tab of await chrome.tabs.query({})) {
        if (tab.id !== undefined) preparePanel(tab.id)
      }
    })
    .catch(() => undefined)
  chrome.tabs.onCreated.addListener((tab) => {
    if (tab.id !== undefined) preparePanel(tab.id)
  })

  Capabilities.initialize().catch(() => null)

  // SumoLink: a phone's assistant, or a linked computer's, reaches this
  // browser's agent server; on a linked computer the other one's assistant is
  // a provider here, and approved sync starts.
  const followLink = () => {
    void syncLinkAgentTarget().catch(() => undefined)
    void syncLinkProvider().catch(() => undefined)
    void joinApprovedSync().catch(() => undefined)
  }
  followLink()
  // Each minute: a restarted agent server gets SumoLink's key back soon.
  void chrome.alarms.create(LINK_AGENT_ALARM, { periodInMinutes: 1 })
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === LINK_AGENT_ALARM) followLink()
  })

  scheduledJobRuns()

  chrome.action.onClicked.addListener(async (tab) => {
    if (typeof tab.id === 'number' && typeof tab.windowId === 'number') {
      await toggleSidePanel({ tabId: tab.id, windowId: tab.windowId })
    }
  })

  onOpenSidePanelWithSearch('open', async (messageData) => {
    if (!isExtensionPage(messageData.sender)) return
    const currentTabsList = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    })
    const currentTab = currentTabsList?.[0]
    if (
      typeof currentTab?.id === 'number' &&
      typeof currentTab.windowId === 'number'
    ) {
      const { opened } = await openSidePanel({
        tabId: currentTab.id,
        windowId: currentTab.windowId,
      })

      if (opened) {
        setTimeout(() => {
          searchActionsStorage.setValue(messageData.data)
        }, 500)
      }
    }
  })

  chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === chrome.runtime.OnInstalledReason.INSTALL) {
      initializeSidePanelOptions().catch(() => null)
    }

    if (details.reason === chrome.runtime.OnInstalledReason.UPDATE) {
      cleanupRetiredStorage().catch(() => null)
      checkAndShowChangelog().catch(() => null)
    }
  })

  onRuntimeMessage(RuntimeMessageType.selectionChanged, ({ data, sender }) => {
    const tabId = sender.tab?.id
    if (tabId === undefined) return
    void setTabSelection(tabId, {
      text: String(data.text).slice(0, MAX_SELECTED_TEXT_LENGTH),
      pageUrl: sender.tab?.url ?? '',
      pageTitle: sender.tab?.title ?? '',
    })
  })

  onRuntimeMessage(RuntimeMessageType.stopAgent, async ({ data }) => {
    await stopAgentStorage.setValue({
      conversationId: data.conversationId,
      timestamp: Date.now(),
    })
  })

  chrome.tabs.onRemoved.addListener((tabId) => {
    void conversationPanelBroker.removeTab(tabId).catch(() => undefined)
    void setTabSelection(tabId, null)
  })

  onServerMessage('checkHealth', async () => {
    try {
      const url = `${await getAgentServerUrl()}/system/health`
      const response = await fetch(url)
      return { healthy: response.ok }
    } catch {
      return { healthy: false }
    }
  })

  onServerMessage('fetchMcpTools', async ({ sender }) => {
    try {
      if (!isExtensionPage(sender)) throw new Error('Not a Sumo page.')
      // The agent server serves /mcp to the MCP port alone, so the extension asks there with the MCP key, as
      // any MCP client does.
      const key = await readMcpKey()
      if (!key) throw new Error('The MCP key has not been created yet.')
      const tools = await fetchMcpTools(await getMcpServerUrl(), {
        authorization: mcpAuthorization(key),
      })
      return { tools }
    } catch (err) {
      return {
        tools: [],
        error: err instanceof Error ? err.message : 'Failed to fetch tools',
      }
    }
  })
})
