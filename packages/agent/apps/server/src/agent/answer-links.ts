/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The links in an answer open what they name. A shop's page of results shows
 * its items' addresses too long to print whole, so a model gave the page of
 * results as every item's link. The pages' own links are kept whole
 * (browser-core, seen-links.ts); here each link of the answer is checked
 * against them on its way to the user:
 *   - a cut address is completed;
 *   - an item's name on a link to a search page gets that item's own address,
 *     when a page of the same site had a link with that name.
 * Any other link stays as the model wrote it.
 */

import type {
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider'
import type { SeenLink, SeenLinks } from '@sumo/browser-core/core/seen-links'
import { siteLabel, siteOf } from '../api/services/consent/site'

const SEARCH_WORDS =
  /^(q|k|s|st|query|search|search_?query|search_?term|searchphrase|keywords?|term|text|_nkw|ntt)$/i
/** How much of a name the page's own words must hold, by weight. */
const ENOUGH = 0.65
/** A word is telling when at most this part of the site's links have it. */
const RARE = 0.25
const LONG_URL = 250

/** What a page of search results was asked for; empty for any other page. */
function searchOf(url: string): string {
  try {
    return [...new URL(url).searchParams]
      .filter(([key]) => SEARCH_WORDS.test(key))
      .map(([, value]) => value)
      .join(' ')
      .trim()
  } catch {
    return ''
  }
}

/** True for a page of search results. */
export function isSearchPage(url: string): boolean {
  return searchOf(url) !== ''
}

function wordsOf(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  // stands and stand, TVs and TV
  return [
    ...new Set(words.map((w) => (w.length > 2 ? w.replace(/s$/, '') : w))),
  ]
}

/**
 * The page's link that `name` names, or undefined when none does for sure. The
 * telling words decide (a brand, a model, a color), not the ones every item of
 * the search has: "55 inch TV stands" names no item.
 */
export function linkNamed(
  name: string,
  links: Iterable<SeenLink>,
  site: string,
): string | undefined {
  const wanted = wordsOf(name)
  const seen = [...links]
    .filter((link) => siteOf(link.page) === site && link.name)
    .map(({ href, page, name }) => ({
      href,
      page,
      words: new Set(wordsOf(name)),
    }))
  if (wanted.length < 2 || seen.length === 0) return undefined
  const label = siteLabel(site)
  const inLinks = new Map(
    wanted.map((w) => [w, seen.filter((link) => link.words.has(w)).length]),
  )
  const weight = (w: string) =>
    Math.log(1 + seen.length / (1 + (inLinks.get(w) ?? 0)))
  const asked = new Set(
    [...new Set(seen.map((link) => link.page))].flatMap((page) =>
      wordsOf(searchOf(page)),
    ),
  )
  const isRare = (w: string) => {
    const count = inLinks.get(w) ?? 0
    if (w.length < 3 || w === label) return false
    return count <= (asked.has(w) ? 3 : Math.max(3, seen.length * RARE))
  }
  const whole = wanted.reduce((sum, w) => sum + weight(w), 0)

  let best: { href: string; score: number; rare: string[] } | undefined
  let rivals = 0
  for (const { href, words } of seen) {
    const held = wanted.filter((w) => words.has(w))
    const rare = held.filter(isRare)
    const score = held.reduce((sum, w) => sum + weight(w), 0) / whole
    if (score < ENOUGH || rare.length === 0 || isSearchPage(href)) continue
    if (!best || score > best.score) {
      best = { href, score, rare }
      rivals = 0
    } else if (score === best.score) {
      rivals++
      // An item's plain address before an ad's detour to it.
      if (href.length < best.href.length) best = { href, score, rare }
    }
  }
  if (!best) return undefined
  if (best.rare.length > 1) return best.href
  // One telling word is enough when it is a name (a color is on many items) and no other link fits as well.
  const isName = (inLinks.get(best.rare[0] ?? '') ?? 0) <= 3
  return isName && rivals === 0 ? best.href : undefined
}

/** The address a link of the answer gets. */
export function repairedUrl(
  name: string,
  url: string,
  links: SeenLinks,
): string {
  const cut = links.completing(url)
  if (cut.length > 0) {
    // Two ads' addresses can start alike: the name says which.
    const wanted = wordsOf(name)
    const shared = (link: SeenLink) => {
      const words = new Set(wordsOf(link.name))
      return wanted.filter((w) => words.has(w)).length
    }
    return cut.reduce((a, b) => (shared(b) >= shared(a) ? b : a)).href
  }
  const site = siteOf(url)
  // A long address no page had was copied wrong.
  const isWrong = url.length > LONG_URL && !links.has(url)
  if (!site || !(isSearchPage(url) || isWrong)) return url
  return linkNamed(name, links.all(), site) ?? url
}

const LINK = /\[([^[\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/g
/** The start of a link whose end has not come yet. */
const OPEN_LINK = /\[[^[\]\n]*(?:\](?:\((?:[^\s()]|\([^\s()]*\)?)*)?)?$/
/** Longer than any link: text that only looks like one is not held back. */
const LONGEST_LINK = 9000

export function repairLinks(text: string, links: SeenLinks): string {
  return text.replace(LINK, (link, name: string, url: string) => {
    const right = repairedUrl(name, url, links)
    // A bracket would end the link early.
    return right === url
      ? link
      : `[${name}](${right.replace(/\(/g, '%28').replace(/\)/g, '%29')})`
  })
}

/** Repairs the links of the model's text as it streams, holding back only a link that is not complete. */
export function createAnswerLinksMiddleware(
  links: SeenLinks,
): LanguageModelV4Middleware {
  return {
    specificationVersion: 'v4',
    wrapGenerate: async ({ doGenerate }) => {
      const result = await doGenerate()
      return {
        ...result,
        content: result.content.map((part) =>
          part.type === 'text'
            ? { ...part, text: repairLinks(part.text, links) }
            : part,
        ),
      }
    },
    wrapStream: async ({ doStream }) => {
      const { stream, ...rest } = await doStream()
      const held = new Map<string, string>()
      const transformed = stream.pipeThrough(
        new TransformStream<
          LanguageModelV4StreamPart,
          LanguageModelV4StreamPart
        >({
          transform(part, controller) {
            if (part.type === 'text-delta') {
              const text = (held.get(part.id) ?? '') + part.delta
              const start = text.search(OPEN_LINK)
              const wait = start >= 0 && text.length - start < LONGEST_LINK
              held.set(part.id, wait ? text.slice(start) : '')
              const ready = repairLinks(
                wait ? text.slice(0, start) : text,
                links,
              )
              if (ready) controller.enqueue({ ...part, delta: ready })
              return
            }
            if (part.type === 'text-end') {
              const rest = held.get(part.id)
              held.delete(part.id)
              if (rest) {
                controller.enqueue({
                  type: 'text-delta',
                  id: part.id,
                  delta: rest,
                })
              }
            }
            controller.enqueue(part)
          },
        }),
      )
      return { stream: transformed, ...rest }
    },
  }
}
