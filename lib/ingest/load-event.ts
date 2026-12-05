// load_event over public pages (issue #1 task 9). Fetches the URL, picks the site's parser,
// and says whether a screenshot (or the user's signed-in browser) would show more guests.
// The load_event tool (lib/tools/live.ts) calls this and ranks paths to the guests.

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

type Fetch = (url: string, init?: { headers?: Record<string, string>; redirect?: "manual" | "follow" }) => Promise<{
  ok: boolean
  status: number
  text(): Promise<string>
  headers?: { get(name: string): string | null }
}>

// Eventbrite's country sites. A pattern like eventbrite.[a-z.]+ would also match
// eventbrite.attacker.com, so the list is explicit.
const EVENTBRITE = /^eventbrite\.(com|ca|co\.uk|com\.au|co\.nz|ie|de|fr|es|it|nl|be|at|ch|pt|se|dk|fi|sg|hk|com\.mx|com\.br|com\.ar|cl|co|com\.pe)$/

export function siteOf(url: string): EventPage["site"] | null {
  const u = (() => { try { return new URL(url) } catch { return null } })()
  if (!u || u.protocol !== "https:" || u.port) return null
  const host = u.hostname.toLowerCase().replace(/^www\./, "")
  if (host === "lu.ma" || host === "luma.com") return "luma"
  if (EVENTBRITE.test(host)) return "eventbrite"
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
    // Redirects are followed by hand, and only to another supported event site (lu.ma → luma.com),
    // so a user-sent link can't bounce the server to an internal address.
    let at = url
    let res = await fetchImpl(at, { headers: { "user-agent": "Mozilla/5.0 (compatible; StanOS)", accept: "text/html" }, redirect: "manual" })
    for (let hops = 0; res.status >= 300 && res.status < 400 && hops < 3; hops++) {
      const loc = res.headers?.get("location")
      const next = loc ? new URL(loc, at).toString() : null
      if (!next || !siteOf(next)) return empty(site, "the link redirects off the event site")
      at = next
      res = await fetchImpl(at, { headers: { "user-agent": "Mozilla/5.0 (compatible; StanOS)", accept: "text/html" }, redirect: "manual" })
    }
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
