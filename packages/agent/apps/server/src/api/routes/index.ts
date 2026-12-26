import { createDiagnosticsRoute } from './diagnostics'
/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { AcpAgentRuntime } from '../../lib/agents/acp/acp-agent-runtime'
import type { OAuthTokenManager } from '../../lib/clients/oauth/token-manager'
import {
  getLaunchKey,
  getMcpPortAccess,
  getMcpPortKey,
} from '../../lib/server-keys'
import { allowPrivateNetworkAccess } from '../middleware/private-network-access'
import { requireLaunchKey } from '../middleware/require-launch-key'
import { requireTrustedOrigin } from '../middleware/require-trusted-origin'
import { ConsentBroker } from '../services/consent/broker'
import { ConversationRuns } from '../services/conversation-runs'
import type { KlavisService } from '../services/klavis'
import { BrowserMcpModule } from '../services/mcp/browser-mcp-module'
import type { Env, HttpServerConfig } from '../types'
import { defaultCorsConfig } from '../utils/cors'
import { requireTrustedAppOrigin } from '../utils/request-auth'
import { createAcpxProbeRoutes } from './acpx-probe'
import { createAgentRoutes } from './agents'
import { createChatRoutes } from './chat'
import { createConversationRoutes } from './conversations'
import { createHealthRoute } from './health'
import { createKlavisRoutes } from './klavis'
import { createLlamaRoutes } from './llama'
import { createMcpRoutes } from './mcp'
import { createMcpManagerRoutes } from './mcp-manager'
import { createOAuthRoutes } from './oauth'
import { createOpenFileRoutes } from './open-file'
import { createPdfTextRoutes } from './pdf-text'
import { createPhoneFilesRoutes } from './phone-files'
import { createPhoneFolderRoutes } from './phone-folder'
import { createPhoneScheduleRoutes } from './phone-schedules'
import { createProviderRoutes } from './provider'
import { createProvidersRoutes } from './providers'
import { createRefinePromptRoutes } from './refine-prompt'
import { createScheduledJobRunRoutes } from './scheduled-job-runs'
import { createScheduledJobRoutes } from './scheduled-jobs'
import { createShutdownRoute } from './shutdown'
import { createStatusRoute } from './status'
import { createStrataRoutes } from './strata'
import { createSumoLinkRoutes } from './sumo-link'

interface CreateApiRoutesDeps {
  agentRoutes?: Hono<Env>
  config: HttpServerConfig
  klavis: KlavisService
  onShutdown: () => void
  tokenManager: OAuthTokenManager | null
}

/** Composes the Sumo HTTP API from the existing route factories. */
export function createApiRoutes(deps: CreateApiRoutesDeps) {
  const { agentRoutes, config, klavis, onShutdown, tokenManager } = deps
  const { browser, sumoId, browserSession, port, resourcesDir, version } =
    config
  const { activity } = config
  const acpRuntime = new AcpAgentRuntime({ serverPort: port, resourcesDir })
  const conversationRuns = new ConversationRuns({
    activity,
    // Sumo: closing a tab a running chat was sent from asks
    // first (the browser's CDP Browser.setAgentRunTabs).
    onGuardedTabsChanged: async (tabIds) => {
      await browser.session.cdp('Browser.setAgentRunTabs', { tabIds })
    },
  })
  // Sumo: steps of a chat's agent that wait for the user's approval; the browser
  // tools and the chat routes must share it.
  const consent = new ConsentBroker()
  // One deep module owns every browser-tool lease and execution effect;
  // both /chat and /mcp must share it for loopback calls to recover context.
  const browserMcp = new BrowserMcpModule({
    version,
    browserSession,
    conversationRuns,
    klavis,
    activity,
    consent,
  })
  const resolvedAgentRoutes =
    agentRoutes ??
    createAgentRoutes({
      onDelete: (agentId) =>
        acpRuntime.closeAllForAgent(agentId, {
          discardPersistentState: true,
        }),
      onUpdate: (agentId) =>
        acpRuntime.closeAllForAgent(agentId, {
          discardPersistentState: true,
        }),
    })

  return (
    new Hono<Env>()
      // Sumo's own parts only: nothing below runs without the launch key.
      .use('/*', requireLaunchKey(getLaunchKey(), getMcpPortKey()))
      .use('/*', allowPrivateNetworkAccess())
      .use('/*', cors(defaultCorsConfig))
      .use('/*', requireTrustedOrigin())
      .route('/system/health', createHealthRoute({ browser }))
      .route('/system/diagnostics', createDiagnosticsRoute(version))
      .route('/system/shutdown', createShutdownRoute({ onShutdown }))
      // Compatibility aliases for shipped browsers that still probe root paths
      // while the server binary can update independently during OTA.
      .route('/health', createHealthRoute({ browser }))
      .route('/shutdown', createShutdownRoute({ onShutdown }))
      .route('/status', createStatusRoute({ browser, activity }))
      .route('/oauth', oauthRoutes(tokenManager))
      .route('/klavis', createKlavisRoutes({ klavis }))
      .route(
        '/mcp',
        createMcpRoutes({
          browserMcp,
        }),
      )
      .route(
        '/mcp-manager',
        createMcpManagerRoutes({
          // The MCP port is the only one outside programs reach /mcp on.
          getMcpUrl: () =>
            `http://127.0.0.1:${getMcpPortAccess()?.port ?? port}/mcp`,
          klavis,
        }),
      )
      .route(
        '/chat',
        createChatRoutes({
          browser,
          browserMcp,
          sumoId,
          klavis,
          aiSdkDevtoolsEnabled: config.aiSdkDevtoolsEnabled,
          serverPort: port,
          resourcesDir,
          activity,
          acpRuntime,
          conversationRuns,
          consent,
        }),
      )
      // Sumo Link: this server proves to the link that it is the PC's Sumo
      // before a phone's chat comes to it (sumo-link.ts).
      .route('/sumo-link', createSumoLinkRoutes({ port, sumoId, activity }))
      // Protected routes. The extension-origin auth middleware is applied per
      // path prefix (Hono's `/prefix/*` also matches the bare list route), so
      // unregistered paths stay 404 and public routes are untouched. Routes are
      // mounted directly; the typed client derives per-route types from the
      // factories (see rpc.ts), not from this composition.
      .use('/acpx/probe/*', requireTrustedAppOrigin())
      .use('/agents/*', requireTrustedAppOrigin())
      .use('/conversations/*', requireTrustedAppOrigin())
      // These carry provider credentials in the clear, so they need the
      // localhost + extension-origin check. The blanket requireTrustedOrigin
      // above only rejects a request that carries a disallowed Origin header;
      // one with no Origin at all passes it. /test-provider reuses a saved
      // credential server-side and /refine-prompt drives an outbound LLM call,
      // so they belong here too.
      .use('/providers/*', requireTrustedAppOrigin())
      .use('/test-provider/*', requireTrustedAppOrigin())
      .use('/refine-prompt/*', requireTrustedAppOrigin())
      .use('/scheduled-jobs/*', requireTrustedAppOrigin())
      .use('/scheduled-job-runs/*', requireTrustedAppOrigin())
      // Sumo: proxies to the local llama runtime, and unload changes its state.
      .use('/llama/*', requireTrustedAppOrigin())
      // Sumo: the panel's PDF drop-in.
      .use('/pdf-text/*', requireTrustedAppOrigin())
      // Sumo: a file link in a reply opens in a tab.
      .use('/open-file/*', requireTrustedAppOrigin())
      // Sumo: the folder for phone chats, set from the PC only.
      .use('/phone-folder/*', requireTrustedAppOrigin())
      // Sumo: the folder's files, opened on a paired phone.
      .use('/phone-files/*', requireTrustedAppOrigin())
      // Sumo: scheduled tasks with a paired phone.
      .use('/schedules/*', requireTrustedAppOrigin())
      .route('/acpx/probe', createAcpxProbeRoutes({ resourcesDir }))
      .route('/agents', resolvedAgentRoutes)
      .route('/conversations', createConversationRoutes())
      .route('/providers', createProvidersRoutes())
      .route('/test-provider', createProviderRoutes({ sumoId }))
      .route('/refine-prompt', createRefinePromptRoutes({ sumoId }))
      .route('/scheduled-jobs', createScheduledJobRoutes())
      .route('/scheduled-job-runs', createScheduledJobRunRoutes())
      .route('/llama', createLlamaRoutes())
      .route('/strata', createStrataRoutes())
      .route('/pdf-text', createPdfTextRoutes())
      .route('/open-file', createOpenFileRoutes({ browser }))
      .route('/phone-folder', createPhoneFolderRoutes())
      .route('/phone-files', createPhoneFilesRoutes())
      .route('/schedules', createPhoneScheduleRoutes())
  )
}

function oauthRoutes(tokenManager: OAuthTokenManager | null) {
  const app = new Hono<Env>()
  if (tokenManager) return app.route('/', createOAuthRoutes({ tokenManager }))

  return app.all('/*', (c) => c.json({ error: 'OAuth not available' }, 503))
}
