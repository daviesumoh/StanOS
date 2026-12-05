// "connect google" over iMessage → Connect Links → a background sync that re-runs every 30
// minutes. Runs as a `scrape` job with a `google` payload (the jobs table allows scrape,
// slow_tool and reminder). When the calendar has an event page in the next 48 hours, StanOS
// reads it and texts who you can meet there, without being asked.

import type { Store, UserRow } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { saveProposed, tellUser } from "@/lib/intros/flow"
import { loadEventTool } from "@/lib/tools/live"
import { accountStatus, composioOn, connectLink, type ComposioOptions } from "./composio"
import { syncGoogle } from "./google"

// A command about the user's own accounts ("connect google", "sync my calendar"), not an ask
// like "connect me with someone at Google".
export const CONNECT_GOOGLE = /^\s*(please\s+)?(connect|link|sync|hook up|add)\s+(my\s+)?(google|gmail|calendar|cal|email|e-?mail|contacts)\b/i

export type GoogleJob = { google: { gmail?: string; calendar?: string; waitUntil?: string; synced?: boolean; told?: string[] } }
export const isGoogleJob = (p: unknown): p is GoogleJob => Boolean(p && typeof p === "object" && "google" in (p as object))

const RESYNC_MS = 30 * 60_000
const POLL_MS = 20_000

export async function startGoogleConnect(store: Store, user: UserRow, now: Date, o: ComposioOptions = {}): Promise<string> {
  if (!composioOn(o)) return "Google sync isn't switched on for this StanOS yet."
  const [gmail, calendar] = await Promise.all([connectLink(user.id, "gmail", o), connectLink(user.id, "googlecalendar", o)])
  store.enqueueJob({
    kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + POLL_MS).toISOString(),
    payload: { google: { gmail: gmail.accountId, calendar: calendar.accountId, waitUntil: new Date(now.getTime() + 20 * 60_000).toISOString() } } satisfies GoogleJob,
  })
  return `Connect Google so I can see who you email and meet. Gmail (headers only, never the text): ${gmail.url}\nCalendar: ${calendar.url}\nI'll text you once it's synced.`
}

/** One run of a Google job: wait for sign-in, sync, text the result, schedule the next run. */
export async function runGoogleJob(store: Store, user: UserRow, job: GoogleJob, now: Date, messenger: Messenger, o: ComposioOptions = {}): Promise<void> {
  const g = job.google
  const statuses = await Promise.all([g.gmail, g.calendar].map((id) => (id ? accountStatus(id, o).catch(() => "UNKNOWN") : Promise.resolve("NONE"))))
  const [gmailOk, calOk] = statuses.map((s) => s === "ACTIVE")
  if (!gmailOk && !calOk) {
    const ended = statuses.every((s) => ["FAILED", "EXPIRED", "REVOKED", "NONE"].includes(s))
    if (!ended && g.waitUntil && now.toISOString() < g.waitUntil) {
      store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + POLL_MS).toISOString(), payload: job })
    } else if (!g.synced) {
      await messenger.send(user.phone, "I didn't get the Google connection. Text \"connect google\" to try again.")
    }
    return
  }
  if (gmailOk && g.gmail) store.upsertAccount({ userId: user.id, provider: "gmail", externalId: g.gmail })
  if (calOk && g.calendar) store.upsertAccount({ userId: user.id, provider: "google_calendar", externalId: g.calendar })
  const r = await syncGoogle(user.id, { gmail: gmailOk ? g.gmail : undefined, calendar: calOk ? g.calendar : undefined }, now, o)
  if (!g.synced) {
    const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`
    const parts = [gmailOk && `${people(r.emailed)} you've emailed`, gmailOk && `${r.contacts} contact${r.contacts === 1 ? "" : "s"}`, calOk && `${people(r.met)} you've met`].filter(Boolean)
    await messenger.send(user.phone, `Google is synced: ${parts.join(", ")}. I'll keep it up to date.`)
  }
  // An event page coming up: read it and say who's there, once per event.
  const told = new Set(g.told ?? [])
  for (const ev of r.upcoming.filter((e) => !told.has(e.url)).slice(0, 1)) {
    told.add(ev.url)
    const out = await loadEventTool(store, { userId: user.id, now }, ev.url).catch(() => null)
    if (!out?.title) continue
    const request = store.listOpenRequests(user.id)[0] ?? store.insertRequest({ userId: user.id, text: `who's at ${ev.url}` })
    const top = out.intros.length ? saveProposed(store, user.id, request.id, out.intros) : null
    await tellUser(store, user.id, `You're going to ${out.title} soon. ${out.summary.replace(/^[^:]+: /, "")}`, top?.id ?? null, messenger)
  }
  store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + RESYNC_MS).toISOString(), payload: { google: { ...g, synced: true, told: [...told] } } satisfies GoogleJob })
}
