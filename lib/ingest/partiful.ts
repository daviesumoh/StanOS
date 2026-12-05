// Partiful public event pages (partiful.com/e/<id>). Not checked against a live page: the
// discover page showed no public event links to look at. This reads what such pages commonly
// embed: JSON-LD if present, Open Graph tags, and host names in Next.js page data. Guest
// lists on Partiful are for invited guests, so the browser agent or a screenshot gets them.

import type { EventPage } from "./event-types.ts"
import { decodeEntities, isoOrNull, ldEvent, ldParties, ldPlace, meta, nextData } from "./html.ts"
import { contact } from "./types.ts"

/** Finds an object with a `hosts` array of {name} anywhere in the page data (depth-limited). */
function findHosts(o: any, depth = 0): string[] {
  if (!o || typeof o !== "object" || depth > 8) return []
  if (Array.isArray(o.hosts)) {
    const names = o.hosts.map((h: any) => (typeof h === "string" ? h : h?.name ?? h?.displayName)).filter(Boolean)
    if (names.length) return names
  }
  for (const v of Object.values(o)) {
    const r = findHosts(v, depth + 1)
    if (r.length) return r
  }
  return []
}

export function parsePartifulPage(html: string, url: string | null = null): EventPage | null {
  const ld = ldEvent(html)
  const m = meta(html)
  const title = ld?.name ?? m["og:title"]
  if (!title) return null
  const hosts = findHosts(nextData(html)?.props?.pageProps)
  const names = hosts.length ? hosts : ldParties(ld?.organizer).map((p) => p.name)
  return {
    site: "partiful",
    id: String(url ?? m["og:url"] ?? "").match(/\/e\/([A-Za-z0-9]+)/)?.[1] ?? null,
    title: decodeEntities(title),
    url: m["og:url"] ?? url,
    start_at: isoOrNull(ld?.startDate),
    end_at: isoOrNull(ld?.endDate),
    timezone: null,
    place: ldPlace(ld?.location),
    hosts: [...new Set(names.map(String))].map((name) => contact("event", { name })),
    guests: [],
    guest_count: null,
    show_guest_list: null,
  }
}
