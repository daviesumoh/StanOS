// "connect google" over iMessage → Connect Links → a background sync that re-runs every 30
// minutes. Runs as a `scrape` job with a `google` payload (the jobs table allows scrape,
// slow_tool and reminder). When the calendar has an event page in the next 48 hours, Moot
// reads it and texts who you can meet there, without being asked.

import { queueResearch } from "@/lib/enrich/research"
import { publicUrl } from "@/lib/cards/cards"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore, UserRow } from "@/lib/db/memory"
import type { Goal } from "@/lib/ranking/parse-request.ts"
import type { Messenger } from "@/lib/intros/flow"
import { saveProposed, tellUser } from "@/lib/intros/flow"
import { loadEventTool } from "@/lib/tools/live"
import { accountStatus, composioOn, connectLink, type ComposioOptions } from "./composio"
import { syncGoogle } from "./google"
import { paidIngestOn, turnedOff } from "@/lib/paid"

// A command about the user's own accounts ("connect google", "sync my calendar"), not an ask
// like "connect me with someone at Google".
export const CONNECT_GOOGLE = /^\s*(please\s+)?(connect|link|sync|hook up|add)\s+(my\s+)?(google|gmail|calendar|cal|email|e-?mail|contacts)\b/i

export type GoogleJob = { google: { gmail?: string; calendar?: string; waitUntil?: string; synced?: boolean; told?: string[] } }
export const isGoogleJob = (p: unknown): p is GoogleJob => Boolean(p && typeof p === "object" && "google" in (p as object))

export const RESYNC_MS = 30 * 60_000
export const POLL_MS = 20_000

export async function startGoogleConnect(store: LiveStore, user: UserRow, now: Date, o: ComposioOptions = {}): Promise<string> {
  if (!composioOn(o)) return turnedOff("Google")
  cacheSet("sync-off", `${user.id}:google`, null, 1)
  const back = (app: string) => `${publicUrl()}/connected?app=${app}`
  const [gmail, calendar] = await Promise.all([connectLink(user.id, "gmail", o, back("gmail")), connectLink(user.id, "googlecalendar", o, back("googlecalendar"))])
  await store.enqueueJob({
    kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + POLL_MS).toISOString(),
    payload: { google: { gmail: gmail.accountId, calendar: calendar.accountId, waitUntil: new Date(now.getTime() + 20 * 60_000).toISOString() } } satisfies GoogleJob,
  })
  return `Let's connect your Google, so I can find the people you actually know. I only look at who you email and meet (names and dates), never what you wrote.\nTap to connect Gmail:\n${gmail.url}\nThen Calendar:\n${calendar.url}\nI'll text you as soon as it's synced.`
}

/** Set by "disconnect google" / "disconnect eventbrite": the sync stops quietly. */
export const syncOff = (userId: string, source: "google" | "outlook" | "eventbrite") => Boolean(cacheGet<boolean>("sync-off", `${userId}:${source}`))

/** An event page coming up: read it and tell the user who's there, as its own closed request. */
export async function tellAboutEvent(store: LiveStore, user: UserRow, url: string, now: Date, messenger: Messenger): Promise<boolean> {
  const out = await loadEventTool(store, { userId: user.id, now }, url).catch(() => null)
  if (!out?.title) return false
  // Its own request, so the ask is worded for the event and doesn't touch what the user asked
  // for; closed at once, so the user's next text isn't read as a follow-up to it.
  const request = await store.insertRequest({ userId: user.id, text: `who's at ${url}`, goal: { kind: "event", event_url: url } as Partial<Goal> })
  const top = out.intros.length ? await saveProposed(store, user.id, request.id, out.intros) : null
  await store.updateRequest(request.id, { status: "done" })
  try { await tellUser(store, user.id, `You're going to ${out.title} soon. ${out.summary.replace(/^[^:]+: /, "")}`, top?.id ?? null, messenger) } catch { /* next event still gets told */ }
  return true
}

/** One run of a Google job: wait for sign-in, sync, text the result, schedule the next run. */
export async function runGoogleJob(store: LiveStore, user: UserRow, job: GoogleJob, now: Date, messenger: Messenger, o: ComposioOptions = {}): Promise<void> {
  if (syncOff(user.id, "google") || !paidIngestOn()) return // off: the job ends, no reschedule, no text
  const g = job.google
  const again = async (ms: number, google: GoogleJob["google"] = g) => {
    await store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + ms).toISOString(), payload: { google } satisfies GoogleJob })
  }
  const send = async (text: string) => { try { await messenger.send(user.phone, text) } catch { /* a failed text mustn't stop syncing */ } }

  const statuses = await Promise.all([g.gmail, g.calendar].map((id) => (id ? accountStatus(id, o).catch(() => "UNKNOWN") : Promise.resolve("NONE"))))
  const [gmailOk, calOk] = statuses.map((s) => s === "ACTIVE")
  if (!gmailOk && !calOk) {
    const ended = statuses.every((s) => ["FAILED", "EXPIRED", "REVOKED", "NONE"].includes(s))
    // An established sync rides out a Composio outage (UNKNOWN) and tries again next round.
    if (g.synced && !ended) return again(RESYNC_MS)
    if (!ended && g.waitUntil && now.toISOString() < g.waitUntil) return again(POLL_MS)
    await send(g.synced ? "Your Google connection stopped working. Text \"connect google\" to reconnect." : "I didn't get the Google connection. Text \"connect google\" to try again.")
    return
  }
  const told = new Set(g.told ?? [])
  try {
    if (gmailOk && g.gmail) await store.upsertAccount({ userId: user.id, provider: `gmail:${g.gmail}`, externalId: g.gmail })
    if (calOk && g.calendar) await store.upsertAccount({ userId: user.id, provider: `google_calendar:${g.calendar}`, externalId: g.calendar })
    const r = await syncGoogle(user.id, { gmail: gmailOk ? g.gmail : undefined, calendar: calOk ? g.calendar : undefined }, now, o)
    if (!g.synced) {
      const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`
      const parts = [gmailOk && `${people(r.emailed)} you've emailed`, gmailOk && `${r.contacts} contact${r.contacts === 1 ? "" : "s"}`, calOk && `${people(r.met)} you've met`].filter(Boolean)
      await send(r.errors.length && !parts.length ? "I connected Google, but couldn't read it yet. I'll try again shortly." : `Google is synced: ${parts.join(", ")}. I'll keep it up to date.`)
      // Now there's a network to learn about: research the strongest ties.
      if (parts.length) await queueResearch(store, user.id, now).catch(() => false)
    }
    // An event page coming up: read it and say who's there, once per event.
    for (const ev of r.upcoming.filter((e) => !told.has(e.url)).slice(0, 1)) {
      told.add(ev.url)
      await tellAboutEvent(store, user, ev.url, now, messenger)
    }
  } finally {
    // Whatever failed above, the next sync is scheduled (unless they disconnected meanwhile).
    if (!syncOff(user.id, "google")) await again(RESYNC_MS, { ...g, synced: true, told: [...told] })
  }
}
