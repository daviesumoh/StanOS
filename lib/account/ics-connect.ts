// Apple Calendar (and any calendar with a public link): Apple has no sign-in we can use, but an
// iCloud calendar can be shared as a public link (Calendar → Share Calendar → Public Calendar).
// StanOS reads it as .ics: upcoming events (for who's-going heads-ups) and, when the feed lists
// attendees, who you meet. Only known calendar hosts, over https, so the server never fetches an
// arbitrary address.

import { createHash } from "node:crypto"
import { calendarContacts, parseIcs, upcomingEventLinks } from "@/lib/ingest/calendar.ts"
import type { LiveStore } from "@/lib/db/memory"
import { saveContacts } from "@/lib/sync/google"

const HOSTS = /^(p\d+-caldav\.icloud\.com|[a-z0-9-]+\.icloud\.com|calendar\.google\.com|outlook\.office365\.com|outlook\.live\.com)$/i

export function calendarLink(input: string): URL | null {
  try {
    const u = new URL(input.trim().replace(/^webcals?:\/\//i, "https://"))
    if (u.protocol !== "https:" || u.port || !HOSTS.test(u.hostname)) return null
    return u
  } catch { return null }
}

export async function syncCalendarLink(store: LiveStore, userId: string, link: URL, now = new Date(), f: typeof fetch = fetch, self: string[] = []) {
  const res = await f(link, { redirect: "error", signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`calendar link ${res.status}`)
  const text = await res.text()
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("not a calendar")
  const events = parseIcs(text.slice(0, 5_000_000))
  // The calendar's owner is whoever organizes or attends most of its events, plus their emails.
  const known = self.map((e) => e.toLowerCase())
  const counts = new Map<string, number>()
  for (const e of events) for (const em of new Set([e.organizer, ...e.attendees].map((p) => p?.email?.toLowerCase()).filter(Boolean) as string[])) counts.set(em, (counts.get(em) ?? 0) + 1)
  const ranked = [...counts].filter(([em]) => !known.includes(em)).sort((a, b) => b[1] - a[1])
  // Only a clear owner: in at least 60% of events and ahead of the next person. A boss who
  // organizes all your 1:1s ties with you, so nobody is guessed.
  const clear = !known.some((em) => counts.has(em)) && ranked[0] && ranked[0][1] >= Math.max(2, 0.6 * events.length) && ranked[0][1] > (ranked[1]?.[1] ?? 0)
  const me = [...known, ...(clear ? [ranked[0][0]] : [])]
  const met = saveContacts(userId, new Set(me), calendarContacts(events, { self: me, now }), "ics_calendar")
  await store.upsertAccount({ userId, provider: `ics:${createHash("sha256").update(link.toString()).digest("hex").slice(0, 10)}`, externalId: link.toString() })
  return { events: events.length, met, upcoming: upcomingEventLinks(events, now, 14).length }
}

// Re-read every 6 hours, as a job.
export type IcsJob = { ics: { url: string } }
export const isIcsJob = (p: unknown): p is IcsJob => Boolean(p && typeof p === "object" && "ics" in (p as object))
export async function queueCalendarLink(store: LiveStore, userId: string, link: URL, now: Date): Promise<void> {
  await store.enqueueJob({ kind: "scrape", userId, runAt: new Date(now.getTime() + 6 * 3_600_000).toISOString(), payload: { ics: { url: link.toString() } } satisfies IcsJob })
}
export async function runIcsJob(store: LiveStore, userId: string, job: IcsJob, now: Date): Promise<void> {
  const link = calendarLink(job.ics.url)
  const accounts = await store.listAccounts(userId)
  if (!link || !accounts.some((a) => a.provider.startsWith("ics:") && a.external_id === job.ics.url)) return // removed
  const user = await store.findUserById(userId)
  await syncCalendarLink(store, userId, link, now, fetch, user?.email ? [user.email] : []).catch(() => undefined)
  await queueCalendarLink(store, userId, link, now)
}
