/**
 * @license
 * Copyright 2025 BrowserOS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

/**
 * Rewrites a provider base URL whose host is `localhost` to `127.0.0.1`.
 *
 * Sumo: on Windows the resolver may prefer IPv6 `::1` for `localhost`, which
 * times out against a local runner (llama.cpp, Ollama, LM Studio) that binds
 * IPv4 only, and Chromium's Private Network Access treats the two hosts as
 * different origins. IPv6 literals, named hosts and remote URLs are left alone.
 * Empty or unparseable input is returned trimmed so the caller's own
 * "baseUrl required" error still fires.
 */
export function normalizeProviderBaseUrl(baseUrl: string | undefined): string {
  const trimmed = baseUrl?.trim() ?? ''
  if (!trimmed) return ''
  try {
    const url = new URL(trimmed)
    if (url.hostname.toLowerCase() !== 'localhost') return trimmed
    url.hostname = '127.0.0.1'
    const rewritten = url.toString()
    // URL.toString() appends "/" to a bare origin; keep the caller's shape.
    return trimmed.endsWith('/') ? rewritten : rewritten.replace(/\/$/, '')
  } catch {
    return trimmed
  }
}
