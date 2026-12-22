/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * Sumo: which steps of the assistant wait for the user's OK.
 *
 * Page text never widens what a step may do. Only the user's own words and
 * the pages they were on when they sent them make up a task's scope, and only
 * their clicks on a consent card add to it. A task is one message from the
 * user, the step rounds included.
 *
 *  - Reading anything: never asks.
 *  - Opening a web address the model wrote: free on a site the user is on,
 *    attached or named, and for search results; any other site asks.
 *  - Typing, keys, form fields, clicks at coordinates and clicks on a control
 *    named like send, buy, delete, post: ask once per site per task.
 *  - Password, card and similar fields: ask every time.
 *  - The computer (a shell command, a file sent to a page, a download) and a
 *    script run inside a page: ask every time.
 *  - With no one to ask (a scheduled task): the named sites act, the rest is
 *    refused.
 *
 * Auto: no card, ever. A step
 * the user's message covers runs; one only page text could ask for is
 * refused, and the model reads why (auto.ts). A javascript: address is
 * refused in every mode.
 */

import {
  autoActingClick,
  autoCommand,
  autoDownload,
  autoLocalPage,
  autoOpen,
  autoScript,
  autoSensitive,
  autoUpload,
  wordsOf,
} from './auto'
import { nonWebKind, siteLabel, siteOf } from './site'

export type ConsentKind =
  | 'open'
  | 'input'
  | 'sensitive'
  | 'command'
  | 'upload'
  | 'download'
  | 'script'
  | 'local-page'
  /** Not an OK: the run waits while the user does a step only they can (login, CAPTCHA). */
  | 'handoff'

/** What a consent card shows: plain words, the exact address or command. */
export interface ConsentAsk {
  kind: ConsentKind
  /** One line: what the assistant wants to do. */
  title: string
  /** The exact address, command, file, field or script. */
  detail: string
  /** The site a task-wide OK covers; set only when the card offers one. */
  site?: string
  /** handoff: the tab the user is asked to take over. */
  tabId?: number
}

export type ConsentVerdict =
  | { verdict: 'allow' }
  | {
      verdict: 'ask'
      ask: ConsentAsk
      /** What Auto decides for this step: a card waiting when the user switches to Auto ends this way. */
      auto: AutoVerdict
    }
  | { verdict: 'refuse'; reason: string }

/** Auto never asks: a step runs or is refused. */
export type AutoVerdict =
  | { verdict: 'allow' }
  | { verdict: 'refuse'; reason: string }

/**
 * The user's switch in the chat: Manual asks, Auto never asks, Social media
 * decides like Auto and allows only a person's input (social.ts).
 */
export type ConsentMode = 'manual' | 'auto' | 'social'

export interface TaskScopeInput {
  /** The user's own words for this task. */
  message: string
  /** Pages the user was on or attached when they sent it. */
  pageUrls: readonly (string | undefined)[]
  /** No one is there to ask (a scheduled task). */
  unattended?: boolean
  /** The user's switch; absent = Manual (other apps' agents never set it). */
  mode?: ConsentMode
}

export interface TaskScope {
  /** Sites of the pages the user was on or attached. */
  readonly pageSites: ReadonlySet<string>
  /** Sites whose address the user wrote (play2048.co). */
  readonly writtenSites: ReadonlySet<string>
  /** The user's words, lowercased (to match a site's own name: amazon). */
  readonly words: ReadonlySet<string>
  /** The user's message, lowercased: what Auto's rules read (auto.ts). */
  readonly message: string
  /** Its words of three or more letters or digits, as addresses are compared. */
  readonly messageWords: ReadonlySet<string>
  /** Task-wide OKs from consent cards: `open:<site>`, `input:<site>`. */
  readonly grants: Set<string>
  readonly unattended: boolean
  /** Changes during a run when the user flips the switch: the next step reads it. */
  mode: ConsentMode
}

const HOST_IN_TEXT =
  /\b((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(?::\d+)?\b/gi

const URL_IN_TEXT = /\bhttps?:\/\/[^\s"'<>()]+/gi
const LOCAL_IN_TEXT = /\b(?:localhost|\d{1,3}(?:\.\d{1,3}){3}):\d{2,5}\b/gi

/** Builds a task's scope from the user's words and pages, nothing else. */
export function buildTaskScope(input: TaskScopeInput): TaskScope {
  const pageSites = new Set<string>()
  for (const url of input.pageUrls) {
    const site = siteOf(url)
    if (site) pageSites.add(site)
  }
  const writtenSites = new Set<string>()
  for (const match of input.message.matchAll(HOST_IN_TEXT)) {
    const host = match[1]
    const site = host ? siteOf(`https://${host}`) : undefined
    // "e.g." or "file.txt" are not sites: keep names with a known-looking
    // top level (two letters or a common generic one).
    if (site && looksLikeSite(site)) writtenSites.add(site)
  }
  // Whole addresses and this computer's servers ("http://localhost:3000",
  // "127.0.0.1:8090"): their port is part of the site.
  for (const match of input.message.matchAll(URL_IN_TEXT)) {
    const site = siteOf(match[0])
    if (site) writtenSites.add(site)
  }
  for (const match of input.message.matchAll(LOCAL_IN_TEXT)) {
    const site = siteOf(`http://${match[0]}`)
    if (site) writtenSites.add(site)
  }
  const words = new Set(
    (input.message.toLowerCase().match(/[\p{L}\p{N}-]+/gu) ?? []).filter(
      (word) => word.length >= 3,
    ),
  )
  return {
    pageSites,
    writtenSites,
    words,
    message: input.message.toLowerCase(),
    messageWords: new Set(wordsOf(input.message)),
    grants: new Set(),
    unattended: input.unattended ?? false,
    mode: input.mode ?? 'manual',
  }
}

const GENERIC_TLDS = new Set([
  'app',
  'ai',
  'blog',
  'com',
  'dev',
  'edu',
  'gov',
  'info',
  'io',
  'net',
  'org',
  'shop',
  'site',
  'store',
  'tech',
  'tv',
  'xyz',
])

function looksLikeSite(site: string): boolean {
  const tld = site.split('.').pop() ?? ''
  return tld.length === 2 || GENERIC_TLDS.has(tld)
}

/** The user is on it, attached it, wrote its address or said its name. */
export function isUserSite(scope: TaskScope, site: string): boolean {
  return (
    scope.pageSites.has(site) ||
    scope.writtenSites.has(site) ||
    scope.words.has(siteLabel(site))
  )
}

const SEARCH_PAGES: ReadonlyArray<{ site: string; path: RegExp }> = [
  { site: 'duckduckgo.com', path: /^\/(html\/?|lite\/?)?$/ },
  { site: 'google.com', path: /^\/search$/ },
  { site: 'bing.com', path: /^\/search$/ },
  { site: 'brave.com', path: /^\/search$/ },
  { site: 'startpage.com', path: /^\/(do\/)?search$/ },
  { site: 'yahoo.com', path: /^\/search$/ },
  { site: 'ecosia.org', path: /^\/search$/ },
  { site: 'qwant.com', path: /^\/$/ },
  { site: 'kagi.com', path: /^\/search$/ },
]

function isSearchResults(url: URL, site: string): boolean {
  return SEARCH_PAGES.some(
    (entry) =>
      entry.site === site &&
      entry.path.test(url.pathname) &&
      (url.searchParams.has('q') || url.searchParams.has('p')),
  )
}

/** The navigate tool opens a bare "example.com" as https. */
export function normalizeAddress(raw: string): string {
  const trimmed = raw.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

const NEW_TAB_PAGES = new Set([
  'chrome://newtab/',
  'chrome://newtab',
  'chrome://new-tab-page/',
  'chrome://new-tab-page',
  'sumo://newtab/',
  'sumo://newtab',
])

/** Opening a web address the model wrote (navigate, a new tab, a window). */
export function decideOpen(scope: TaskScope, rawUrl: string): ConsentVerdict {
  const address = normalizeAddress(rawUrl)
  const local = nonWebKind(address)
  if (local === 'blank' || NEW_TAB_PAGES.has(address)) {
    return { verdict: 'allow' }
  }
  if (local === 'script') {
    return {
      verdict: 'refuse',
      reason: 'A javascript: address is never opened.',
    }
  }
  if (local) {
    return ask(
      scope,
      {
        kind: 'local-page',
        title: 'Open a page of the browser or the computer',
        detail: address,
      },
      autoLocalPage(scope, address),
    )
  }
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return { verdict: 'refuse', reason: `Not a web address: ${rawUrl}` }
  }
  const site = siteOf(address)
  if (!site)
    return { verdict: 'refuse', reason: `Not a web address: ${rawUrl}` }
  if (
    isUserSite(scope, site) ||
    scope.grants.has(`open:${site}`) ||
    scope.grants.has(`input:${site}`) ||
    isSearchResults(url, site)
  ) {
    return { verdict: 'allow' }
  }
  return ask(
    scope,
    {
      kind: 'open',
      title: `Open ${site}, which your request did not mention`,
      detail: address,
      site,
    },
    autoOpen(scope, url, site),
  )
}

/** Control names that send, buy, delete, post or change an account. */
const ACTING_NAME =
  /\b(send|submit|post|publish|reply|comment|tweet|retweet|repost|delete|remove|erase|trash|discard|pay|buy|purchase|order|checkout|check out|subscribe|unsubscribe|transfer|withdraw|donate|tip|confirm|approve|authori[sz]e|accept|agree|allow|sign up|register|join|install|uninstall|download|upload|share|invite|follow|unfollow|block|unblock|mute|report|like|save|update|apply|book|reserve|log ?out|sign ?out|deactivate|disable|enable|close account|cancel|forward|archive|add to cart|place)\b/i

export function isActingName(name: string | undefined): boolean {
  return Boolean(name && ACTING_NAME.test(name))
}

export type PageAction =
  /** Typing, keys, form fields, drags, clicks at coordinates. */
  | { type: 'input'; what: string }
  /** A click on a control from the snapshot, by its accessible name. */
  | { type: 'click'; name?: string }
  /** Typing into a password, card or similar field; `value` = what would be typed. */
  | { type: 'sensitive'; field: string; value?: string }

/** A step on a page: `site` undefined = a page that is not on the web. */
export function decidePageAction(
  scope: TaskScope,
  pageUrl: string | undefined,
  action: PageAction,
): ConsentVerdict {
  const site = siteOf(pageUrl)
  const where = site ?? pageUrl ?? 'this page'
  if (action.type === 'sensitive') {
    return ask(
      scope,
      {
        kind: 'sensitive',
        title: `Type into ${action.field} on ${where}`,
        detail: `${action.field} on ${pageUrl ?? where}`,
      },
      autoSensitive(
        scope,
        action.field,
        where,
        action.value,
        Boolean(site && isUserSite(scope, site)),
      ),
    )
  }
  if (action.type === 'click' && !isActingName(action.name)) {
    return { verdict: 'allow' }
  }
  if (site && scope.grants.has(`input:${site}`)) return { verdict: 'allow' }
  if (scope.unattended && site && isUserSite(scope, site)) {
    return { verdict: 'allow' }
  }
  const what =
    action.type === 'click' ? `click "${action.name ?? ''}"` : action.what
  return ask(
    scope,
    {
      kind: 'input',
      title: `Type, press keys and use buttons on ${where}`,
      detail: `First step: ${what} on ${pageUrl ?? where}`,
      ...(site && { site }),
    },
    (action.type === 'click' && autoActingClick(scope, action.name, where)) || {
      verdict: 'allow',
    },
  )
}

/**
 * The computer or a page script. `subject` is the whole command, script or
 * file list Auto reads (the card's detail may be cut short).
 */
export function decideMachine(
  scope: TaskScope,
  kind: 'command' | 'upload' | 'download' | 'script' | 'tool',
  title: string,
  detail: string,
  subject: string | readonly string[] = detail,
): ConsentVerdict {
  const text = typeof subject === 'string' ? subject : subject.join('\n')
  const auto: AutoVerdict =
    kind === 'command'
      ? autoCommand(scope, text)
      : kind === 'upload'
        ? autoUpload(
            scope,
            typeof subject === 'string'
              ? subject.split('\n').filter(Boolean)
              : [...subject],
          )
        : kind === 'download'
          ? autoDownload(scope)
          : kind === 'script'
            ? autoScript(text)
            : { verdict: 'allow' }
  return ask(
    scope,
    { kind: kind === 'tool' ? 'script' : kind, title, detail },
    auto,
  )
}

function ask(
  scope: TaskScope,
  request: ConsentAsk,
  auto: AutoVerdict,
): ConsentVerdict {
  if (scope.mode !== 'manual') return auto
  if (scope.unattended) {
    return {
      verdict: 'refuse',
      reason: `${request.title} needs the user's OK, and this task runs with no one to ask. Do only what stays on the sites the task names.`,
    }
  }
  return { verdict: 'ask', ask: request, auto }
}

/** What a "for this task" OK on a card adds to the scope. */
export function grantFor(request: ConsentAsk): string | undefined {
  if (!request.site) return undefined
  if (request.kind === 'open') return `open:${request.site}`
  if (request.kind === 'input') return `input:${request.site}`
  return undefined
}
