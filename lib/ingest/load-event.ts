// load_event over public pages (issue #1 task 9). Fetches the URL, picks the site's parser,
// and says whether a screenshot (or the user's signed-in browser) would show more guests.
// Not wired into lib/tools/stubs.ts yet: Rohan's tool layer can call this directly.

import type { EventPage } from "./event-types.ts"
import { parseEventbritePage } from "./eventbrite.ts"
import { parseLumaPage } from "./luma.ts"
import { parseMeetupPage } from "./meetup.ts"
import { parsePartifulPage } from "./partiful.ts"
import type { Contact } from "./types.ts"

export interface LoadedEvent {
  site: EventPage["site"] | null
  title: string | null
  start_at: string | null
  place: string | null
  hosts: Contact[]
  guests: Contact[]
  guest_count: number | null
  /** True when the page lists fewer guests than registered, or none: ask for a screenshot. */
  needs_screenshot: boolean
  error?: string
}

type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

export function siteOf(url: string): EventPage["site"] | null {
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, "") } catch { return "" } })()
  if (host === "lu.ma" || host === "luma.com") return "luma"
  if (/^eventbrite\.[a-z.]+$/.test(host)) return "eventbrite"
  if (host === "partiful.com") return "partiful"
  if (host === "meetup.com") return "meetup"
  return null
}

const PARSERS = { luma: parseLumaPage, eventbrite: parseEventbritePage, partiful: parsePartifulPage, meetup: parseMeetupPage }

export function parseEventPage(site: EventPage["site"], html: string, url: string): EventPage | null {
  return PARSERS[site](html, url)
}

const empty = (site: LoadedEvent["site"], error: string): LoadedEvent =>
  ({ site, title: null, start_at: null, place: null, hosts: [], guests: [], guest_count: null, needs_screenshot: true, error })

export async function loadEvent(url: string, fetchImpl: Fetch = fetch as unknown as Fetch): Promise<LoadedEvent> {
  const site = siteOf(url)
  if (!site) return empty(null, "unsupported site: send a screenshot of the guest list")
  let html: string
  try {
    const res = await fetchImpl(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; StanOS)", accept: "text/html" } })
    if (!res.ok) return empty(site, `page returned ${res.status}`)
    html = await res.text()
  } catch (e) {
    return empty(site, `fetch failed: ${(e as Error).message}`)
  }
  const page = parseEventPage(site, html, url)
  if (!page) return empty(site, "couldn't read the event from the page")
  return {
    site,
    title: page.title,
    start_at: page.start_at,
    place: page.place,
    hosts: page.hosts,
    guests: page.guests,
    guest_count: page.guest_count,
    needs_screenshot: page.guests.length === 0 || (page.guest_count != null && page.guest_count > page.guests.length),
  }
}
