// Apple Calendar (and any calendar with a public link): Apple has no sign-in we can use, but an
// iCloud calendar can be shared as a public link (Calendar → Share Calendar → Public Calendar).
// StanOS reads it as .ics: upcoming events (for who's-going heads-ups) and, when the feed lists
// attendees, who you meet. Only known calendar hosts, over https, so the server never fetches an
// arbitrary address.

import { createHash } from "node:crypto"
import { calendarContacts, parseIcs, upcomingEventLinks } from "@/lib/ingest/calendar.ts"
import type { Store } from "@/lib/db/memory"
import { saveContacts } from "@/lib/sync/google"

const HOSTS = /^(p\d+-caldav\.icloud\.com|[a-z0-9-]+\.icloud\.com|calendar\.google\.com|outlook\.office365\.com|outlook\.live\.com)$/i

export function calendarLink(input: string): URL | null {
  try {
    const u = new URL(input.trim().replace(/^webcals?:\/\//i, "https://"))
    if (u.protocol !== "https:" || u.port || !HOSTS.test(u.hostname)) return null
    return u
  } catch { return null }
}

export async function syncCalendarLink(store: Store, userId: string, link: URL, now = new Date(), f: typeof fetch = fetch) {
  const res = await f(link, { redirect: "error" })
  if (!res.ok) throw new Error(`calendar link ${res.status}`)
  const text = await res.text()
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("not a calendar")
  const events = parseIcs(text.slice(0, 5_000_000))
  const met = saveContacts(userId, new Set(), calendarContacts(events, { self: [], now }), "ics_calendar")
  store.upsertAccount({ userId, provider: `ics:${createHash("sha256").update(link.toString()).digest("hex").slice(0, 10)}`, externalId: link.toString() })
  return { events: events.length, met, upcoming: upcomingEventLinks(events, now, 14).length }
}
