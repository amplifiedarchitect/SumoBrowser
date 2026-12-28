/**
 * @license
 * Copyright 2026 Amplified Architect
 * SPDX-License-Identifier: AGPL-3.0-or-later
 *
 * The links of the pages the assistant looked at, whole. A snapshot shows a long
 * address cut (snapshot/render.ts), and a cut address opens nothing: here it is
 * found again, for the page to open and for the link in the answer.
 */

export interface SeenLink {
  /** The words on the link. */
  name: string
  /** Its whole address. */
  href: string
  /** The page it was on. */
  page: string
}

/** A snapshot shows this much of an address, then the mark. */
export const MAX_URL_CHARS = 300
export const CUT = '…'
/** A shorter start fits too many addresses to say which one was meant. */
const SHORTEST_CUT = 60
const MOST = 6000
const LONGEST_HREF = 8000

export class SeenLinks {
  private readonly links = new Map<string, SeenLink>()

  note(link: SeenLink): void {
    if (!/^https?:/i.test(link.href) || link.href.length > LONGEST_HREF) return
    const before = this.links.get(link.href)
    // The same address is often a picture and a title: the longer words stay.
    const name =
      before && before.name.length > link.name.length ? before.name : link.name
    this.links.delete(link.href)
    this.links.set(link.href, { ...link, name })
    if (this.links.size > MOST) {
      const oldest = this.links.keys().next().value
      if (oldest !== undefined) this.links.delete(oldest)
    }
  }

  /** Newest last. */
  all(): Iterable<SeenLink> {
    return this.links.values()
  }

  has(url: string): boolean {
    return this.links.has(url)
  }

  /** The links an address stands for that was written as a snapshot shows it, cut; none for any other. */
  completing(url: string): SeenLink[] {
    const start = url.replace(/(?:…|%E2%80%A6|\.\.\.)$/i, '')
    // Copied without the mark, it is known by its length.
    const least = start.length < url.length ? SHORTEST_CUT : MAX_URL_CHARS
    if (start.length < least || this.links.has(url)) return []
    return [...this.links.values()].filter(({ href }) => href.startsWith(start))
  }

  /** The whole address of a cut one. */
  whole(url: string): string | undefined {
    return this.completing(url).at(-1)?.href
  }
}
