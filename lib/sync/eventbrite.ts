// Eventbrite through Composio: the user's upcoming tickets, so Moot can line up intros before
// they go (who's there and who can introduce them, via the same event reader as a pasted link).
// Composio holds the tokens; we read GET /v3/users/me/orders through its proxy, as the user.

import { publicUrl } from "@/lib/cards/cards"
import { cacheSet } from "@/lib/cache"
import type { LiveStore, UserRow } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { accountStatus, composioOn, connectLink, proxyGet, type ComposioOptions } from "./composio"
import { POLL_MS, RESYNC_MS, syncOff, tellAboutEvent } from "./flow"
import { paidIngestOn, turnedOff } from "@/lib/paid"

export const CONNECT_EVENTBRITE = /^\s*(please\s+)?(connect|link|sync|add)\s+(my\s+)?eventbrite\b/i
export type EventbriteJob = { eventbrite: { account: string; waitUntil?: string; synced?: boolean; told?: string[] } }
export const isEventbriteJob = (p: unknown): p is EventbriteJob => Boolean(p && typeof p === "object" && "eventbrite" in (p as object))

const API = "https://www.eventbriteapi.com/v3"
const DAY = 86_400_000

export async function startEventbriteConnect(store: LiveStore, user: UserRow, now: Date, o: ComposioOptions = {}): Promise<string> {
  if (!composioOn(o)) return turnedOff("Eventbrite")
  cacheSet("sync-off", `${user.id}:eventbrite`, null, 1)
  const link = await connectLink(user.id, "eventbrite", o, `${publicUrl()}/connected?app=eventbrite`)
  await store.enqueueJob({
    kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + POLL_MS).toISOString(),
    payload: { eventbrite: { account: link.accountId, waitUntil: new Date(now.getTime() + 20 * 60_000).toISOString() } } satisfies EventbriteJob,
  })
  return `Let's connect Eventbrite, so I can line up intros before your events. I only see your upcoming tickets (event names and dates).\nTap to connect:\n${link.url}`
}

type Order = { event?: { name?: { text?: string }; start?: { utc?: string }; url?: string; status?: string } | null }

/** Upcoming events the user has tickets for, soonest first. */
export async function upcomingTickets(userId: string, account: string, now: Date, o: ComposioOptions = {}) {
  const r = await proxyGet<{ orders?: Order[] }>(userId, account, `${API}/users/me/orders/`, { expand: "event", time_filter: "current_future" }, o)
  const seen = new Map<string, { title: string | null; start: string; url: string }>()
  for (const ord of r.orders ?? []) {
    const ev = ord.event
    if (!ev?.url || !ev.start?.utc || ev.status === "canceled") continue
    if (ev.start.utc < now.toISOString()) continue
    if (!seen.has(ev.url)) seen.set(ev.url, { title: ev.name?.text ?? null, start: ev.start.utc, url: ev.url })
  }
  return [...seen.values()].sort((a, b) => a.start.localeCompare(b.start))
}

export async function runEventbriteJob(store: LiveStore, user: UserRow, job: EventbriteJob, now: Date, messenger: Messenger, o: ComposioOptions = {}): Promise<void> {
  if (syncOff(user.id, "eventbrite") || !paidIngestOn()) return // off: the job ends, no reschedule, no text
  const e = job.eventbrite
  const again = async (ms: number, eventbrite: EventbriteJob["eventbrite"] = e) => {
    await store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + ms).toISOString(), payload: { eventbrite } satisfies EventbriteJob })
  }
  const send = async (text: string) => { try { await messenger.send(user.phone, text) } catch { /* keep syncing */ } }
  const status = await accountStatus(e.account, o).catch(() => "UNKNOWN")
  if (status !== "ACTIVE") {
    const ended = ["FAILED", "EXPIRED", "REVOKED"].includes(status)
    if (e.synced && !ended) return again(RESYNC_MS)
    if (!ended && e.waitUntil && now.toISOString() < e.waitUntil) return again(POLL_MS)
    await send(e.synced ? "Your Eventbrite connection stopped working. Text \"connect eventbrite\" to reconnect." : "I didn't get the Eventbrite connection. Text \"connect eventbrite\" to try again.")
    return
  }
  const told = new Set(e.told ?? [])
  try {
    await store.upsertAccount({ userId: user.id, provider: "eventbrite", externalId: e.account })
    const tickets = await upcomingTickets(user.id, e.account, now, o)
    if (!e.synced) {
      const next = tickets[0]
      await send(tickets.length
        ? `Eventbrite is connected: ${tickets.length} upcoming event${tickets.length === 1 ? "" : "s"}${next?.title ? `, next is ${next.title}` : ""}. A couple of days before each, I'll tell you who's going and who can introduce you.`
        : "Eventbrite is connected. No upcoming tickets yet; when you get one, I'll tell you who's going before you go.")
    }
    // Within three days: who's there and who can introduce them, once per event.
    for (const t of tickets.filter((t) => !told.has(t.url) && Date.parse(t.start) - now.getTime() < 3 * DAY).slice(0, 1)) {
      told.add(t.url)
      await tellAboutEvent(store, user, t.url, now, messenger)
    }
  } catch { /* try again next round */ } finally {
    if (!syncOff(user.id, "eventbrite")) await again(RESYNC_MS, { ...e, synced: true, told: [...told] })
  }
}
