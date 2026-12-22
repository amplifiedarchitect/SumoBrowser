/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * A "site" for the assistant's consent rules: the registrable part of a web
 * address (mail.google.com and accounts.google.com are both google.com).
 * No public-suffix list ships with the server, so two-level country domains
 * (bbc.co.uk) and shared hosting (anyone.github.io) are named here: each
 * tenant of a shared host is its own site.
 */

const COUNTRY_SECOND_LEVEL = new Set([
  'ac',
  'co',
  'com',
  'edu',
  'go',
  'gob',
  'gov',
  'ltd',
  'mil',
  'ne',
  'net',
  'nic',
  'or',
  'org',
  'plc',
  'sch',
])

/** Hosts where every subdomain belongs to a different owner. */
const SHARED_HOSTS = new Set([
  'appspot.com',
  'azurewebsites.net',
  'blogspot.com',
  'cloudfront.net',
  'firebaseapp.com',
  'fly.dev',
  'github.io',
  'gitlab.io',
  'glitch.me',
  'herokuapp.com',
  'neocities.org',
  'netlify.app',
  'ngrok-free.app',
  'ngrok.io',
  'onrender.com',
  'pages.dev',
  'repl.co',
  's3.amazonaws.com',
  'substack.com',
  'tumblr.com',
  'vercel.app',
  'web.app',
  'wordpress.com',
  'workers.dev',
])

function isIpAddress(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')
}

/** The site of a host name, e.g. `mail.google.com` -> `google.com`. */
export function siteOfHost(rawHost: string): string {
  const host = rawHost.toLowerCase().replace(/\.$/, '')
  if (isIpAddress(host)) return host
  const labels = host.split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  const lastTwo = labels.slice(-2).join('.')
  const lastThree = labels.slice(-3).join('.')
  if (SHARED_HOSTS.has(lastTwo) || SHARED_HOSTS.has(lastThree)) {
    // anyone.github.io, bucket.s3.amazonaws.com
    return SHARED_HOSTS.has(lastThree) && labels.length >= 4
      ? labels.slice(-4).join('.')
      : lastThree
  }
  const tld = labels[labels.length - 1] ?? ''
  const second = labels[labels.length - 2] ?? ''
  if (tld.length === 2 && COUNTRY_SECOND_LEVEL.has(second)) return lastThree
  return lastTwo
}

function isLocalHost(host: string): boolean {
  return (
    isIpAddress(host) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.startsWith('[')
  )
}

/**
 * The site of an http(s) address; undefined for anything else. On this
 * computer or an address by number, the port is part of the site: each local
 * port is its own service (Sumo's own server among them).
 */
export function siteOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined
    }
    if (!parsed.hostname) return undefined
    const host = parsed.hostname.toLowerCase()
    if (isLocalHost(host)) {
      const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
      return `${host}:${port}`
    }
    return siteOfHost(host)
  } catch {
    return undefined
  }
}

/** The site's own name, e.g. `amazon` for amazon.co.uk, `play2048` for play2048.co. */
export function siteLabel(site: string): string {
  if (isIpAddress(site)) return site
  const labels = site.split('.')
  const tld = labels[labels.length - 1] ?? ''
  const second = labels[labels.length - 2] ?? ''
  if (
    labels.length >= 3 &&
    tld.length === 2 &&
    COUNTRY_SECOND_LEVEL.has(second)
  ) {
    return labels[labels.length - 3] ?? site
  }
  return labels.length >= 2 ? (labels[labels.length - 2] ?? site) : site
}

/** A page inside the browser or the computer rather than on the web. */
export type NonWebKind = 'blank' | 'browser' | 'file' | 'script' | 'other'

export function nonWebKind(url: string): NonWebKind | undefined {
  let protocol: string
  try {
    protocol = new URL(url).protocol
  } catch {
    // A bare "example.com" opens as https in the navigate tool.
    return undefined
  }
  if (protocol === 'http:' || protocol === 'https:') return undefined
  if (url === 'about:blank') return 'blank'
  if (protocol === 'javascript:') return 'script'
  if (protocol === 'file:') return 'file'
  if (
    protocol === 'chrome:' ||
    protocol === 'sumo:' ||
    protocol === 'chrome-extension:' ||
    protocol === 'about:' ||
    protocol === 'edge:'
  ) {
    return 'browser'
  }
  return 'other'
}
