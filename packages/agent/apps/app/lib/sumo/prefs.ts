/** @public */
export const SUMO_PREFS = {
  MCP_PORT: 'sumo.server.mcp_port',
  THIRD_PARTY_LLM_PROVIDERS: 'sumo.third_party_llm.providers',
  PROXY_PORT: 'sumo.server.proxy_port',
  SERVER_PORT: 'sumo.server.server_port',
  /** Local State: the key the MCP port asks of every client (Settings > Sumo as MCP; "" makes a new one). */
  MCP_KEY: 'sumo.server.mcp_key',
  /** The agent server's per-launch key: the browser keeps it in memory, never in a file. */
  LAUNCH_KEY: 'sumo.server.launch_key',
  RESTART_SERVER: 'sumo.server.restart_requested',
  SHOW_LLM_CHAT: 'sumo.show_llm_chat',
  SHOW_TOOLBAR_LABELS: 'sumo.show_toolbar_labels',
  VERTICAL_TABS_ENABLED: 'sumo.vertical_tabs_enabled',
  SHIELDS_ENABLED: 'sumo.shields_enabled',
  /** Per-site Shields from the address-bar switch: { host: on/off }. */
  SHIELDS_SITES: 'sumo.shields_sites',
  /** Shields protections, the default for every site (on by default). */
  SHIELDS_ADS: 'sumo.shields.ads',
  SHIELDS_FINGERPRINTING: 'sumo.shields.fingerprinting',
  SHIELDS_HTTPS_UPGRADE: 'sumo.shields.https_upgrade',
  /** Per-site protections from the Shields panel: { host: { ads|fingerprinting|cookies|https: on/off } }. */
  SHIELDS_SITE_CATEGORIES: 'sumo.shields_site_categories',
  /** Chromium's own third-party cookie setting (0 allow, 1 block third-party), the cookies protection's default. */
  COOKIE_CONTROLS_MODE: 'profile.cookie_controls_mode',
  /** Local State: Tor windows' bridges, 'off' | 'obfs4' | 'snowflake' | 'custom' (read when Tor starts). */
  TOR_BRIDGES: 'sumo.tor.bridges',
  /** Local State: the user's own bridge lines, one a line. */
  TOR_CUSTOM_BRIDGES: 'sumo.tor.custom_bridges',
  /** Local State; off by default: no component update reaches Google. */
  COMPONENT_UPDATES_ENABLED: 'sumo.component_updates_enabled',
  /** Local State; on by default: automation may open 5 tabs every 10 s. */
  AUTOMATION_TAB_LIMIT_ENABLED: 'sumo.automation_tab_limit_enabled',
  /** Local State; on by default: Sumo notifications (bottom-right popup). */
  NOTICES_ENABLED: 'sumo.notices.enabled',
  /** Local State; days between two notifications (3 or 7). */
  NOTICES_INTERVAL_DAYS: 'sumo.notices.interval_days',
  /** Profile pref; on by default: closing a window with 2+ tabs asks first. */
  CLOSE_WARNING_ENABLED: 'sumo.close_warning.enabled',
  /** Local State; on by default: the first launch after a Sumo feature update opens sumo://whats-new. */
  WHATS_NEW_ENABLED: 'sumo.whats_new.enabled',
  /** Local State; off by default: SumoLink (sumo-link.exe and its tor run while Sumo does). */
  LINK_ENABLED: 'sumo.link.enabled',
  /** Local State; on by default: while SumoLink is on, closing Sumo keeps it running in the system tray. */
  LINK_TRAY_ON_CLOSE: 'sumo.link.tray_on_close',
  /** Local State; on by default: while SumoLink and its tray setting are on, Sumo starts with the computer, into the tray. */
  LINK_START_AT_LOGIN: 'sumo.link.start_at_login',
  /** Written by the browser: Windows keeps the Store app's start off. */
  LINK_START_BLOCKED: 'sumo.link.start_blocked',
  /** Local State; on by default: the notice shown when Sumo goes to the tray ("Don't show this again" turns it off). */
  LINK_TRAY_NOTICE: 'sumo.link.tray_notice',
  /** Local State, set by the browser while sumo-link runs: its control API. */
  LINK_CONTROL_PORT: 'sumo.link.control_port',
  LINK_CONTROL_TOKEN: 'sumo.link.control_token',
} as const
