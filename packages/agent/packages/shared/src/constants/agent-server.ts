/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Sumo's agent extension. The browser (gn sumo_agent_extension_id), SumoLink
 * (agent.go) and the test scripts (sumo_cdp.py) write the same ID.
 */
export const SUMO_AGENT_EXTENSION_ID = 'ecofhaglfmcenbodjofeljcmbjidndea'

/**
 * Carries the per-launch key on every request to the agent server. The
 * browser (sumo_launch_keys.h) and SumoLink (agent.go) write the same name.
 */
export const LAUNCH_KEY_HEADER = 'X-Sumo-Key'
