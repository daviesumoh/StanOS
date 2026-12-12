// Microsoft Outlook (mail and calendar) through Composio: the same signals as Gmail and Google
// Calendar, from Microsoft Graph. Sent mail: who you email and when (recipients only, never
// bodies). Calendar: who you meet (meetings of 8 or fewer) and upcoming event links.

import { calendarContacts, upcomingEventLinks, type IcsEvent } from "@/lib/ingest/calendar.ts"
import { contact, type Contact } from "@/lib/ingest/types.ts"
import { accountStatus, composioOn, connectLink, proxyGet, type ComposioOptions } from "./composio"
import { cacheSet } from "@/lib/cache"
import { publicUrl } from "@/lib/cards/cards"
import type { LiveStore, UserRow } from "@/lib/db/memory"
import type { Messenger } from "@/lib/intros/flow"
import { RESYNC_MS, syncOff, tellAboutEvent } from "./flow"
import { saveContacts } from "./google"
import { paidIngestOn, turnedOff } from "@/lib/paid"

const GRAPH = "https://graph.microsoft.com/v1.0"
type Addr = { emailAddress?: { address?: string; name?: string } }
type Msg = { toRecipients?: Addr[]; ccRecipients?: Addr[]; sentDateTime?: string }
type Ev = { subject?: string; start?: { dateTime?: string; timeZone?: string }; end?: { dateTime?: string }; isCancelled?: boolean; location?: { displayName?: string }; bodyPreview?: string; webLink?: string; attendees?: (Addr & { status?: { response?: string } })[]; organizer?: Addr }

const iso = (d?: string) => (d ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? d : `${d}Z`).toISOString() : null)

export async function outlookSync(userId: string, account: string, now = new Date(), o: ComposioOptions = {}) {
  const me = await proxyGet<{ mail?: string; userPrincipalName?: string }>(userId, account, `${GRAPH}/me`, { $select: "mail,userPrincipalName" }, o)
  const self = new Set([me.mail, me.userPrincipalName].filter(Boolean).map((e) => e!.toLowerCase()))
  // Sent mail, last year: who and when.
  const seen = new Map<string, Contact & { email_count: number; last_email_at: string | null }>()
  let page = await proxyGet<{ value?: Msg[]; "@odata.nextLink"?: string }>(userId, account, `${GRAPH}/me/mailFolders/sentitems/messages`, {
    $select: "toRecipients,ccRecipients,sentDateTime", $top: 100, $filter: `sentDateTime ge ${new Date(now.getTime() - 365 * 86_400_000).toISOString()}`,
  }, o)
  for (let pages = 0; pages < 10; pages++) {
    for (const m of page.value ?? []) {
      for (const r of [...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])]) {
        const email = r.emailAddress?.address?.toLowerCase()
        if (!email || self.has(email)) continue
        const c = seen.get(email) ?? { ...contact("gmail" as never, { name: r.emailAddress?.name ?? null, emails: [email] }), email_count: 0, last_email_at: null }
        c.email_count++
        const at = iso(m.sentDateTime)
        if (at && (!c.last_email_at || at > c.last_email_at)) c.last_email_at = at
        seen.set(email, c)
      }
    }
    const next = page["@odata.nextLink"]
    if (!next) break
    page = await proxyGet(userId, account, next, {}, o)
  }
  // Calendar: a year back, two weeks ahead.
  const evs: Ev[] = []
  let cal = await proxyGet<{ value?: Ev[]; "@odata.nextLink"?: string }>(userId, account, `${GRAPH}/me/calendarView`, {
    startDateTime: new Date(now.getTime() - 365 * 86_400_000).toISOString(), endDateTime: new Date(now.getTime() + 14 * 86_400_000).toISOString(),
    $select: "subject,start,end,isCancelled,location,bodyPreview,webLink,attendees,organizer", $top: 500,
  }, o)
  for (let pages = 0; pages < 10; pages++) {
    evs.push(...(cal.value ?? []))
    const next = cal["@odata.nextLink"]
    if (!next) break
    cal = await proxyGet(userId, account, next, {}, o)
  }
  const person = (a?: Addr) => (a?.emailAddress?.address ? { email: a.emailAddress.address.toLowerCase(), name: a.emailAddress.name ?? null, partstat: null } : null)
  const events: IcsEvent[] = evs.map((e) => ({
    uid: null, summary: e.subject ?? null, start: iso(e.start?.dateTime), end: iso(e.end?.dateTime), location: e.location?.displayName ?? null,
    description: e.bodyPreview ?? null, url: null, status: e.isCancelled ? "CANCELLED" : null, organizer: person(e.organizer),
    attendees: (e.attendees ?? []).map(person).filter((p): p is NonNullable<typeof p> => Boolean(p)),
  }))
  const met = calendarContacts(events, { self: [...self], now })
  return {
    emailed: saveContacts(userId, self, [...seen.values()], "outlook"),
    met: saveContacts(userId, self, met, "outlook_calendar"),
    upcoming: upcomingEventLinks(events, now, 2),
  }
}

// ---- As a job (queued by the web connect): sync, text what was found, re-sync every 30 min.

export type OutlookJob = { outlook: { account: string; synced?: boolean; told?: string[]; waitUntil?: string } }
export const isOutlookJob = (p: unknown): p is OutlookJob => Boolean(p && typeof p === "object" && "outlook" in (p as object))

export async function runOutlookJob(store: LiveStore, user: UserRow, job: OutlookJob, now: Date, messenger: Messenger, o: ComposioOptions = {}): Promise<void> {
  if (!paidIngestOn()) return // off: the job ends, no reschedule, no text
  if (syncOff(user.id, "outlook")) return
  const j = job.outlook
  const status = await accountStatus(j.account, o).catch(() => "UNKNOWN")
  if (["FAILED", "EXPIRED", "REVOKED"].includes(status)) return
  // Never finished signing in: stop once the link has had its 20 minutes.
  if (status !== "ACTIVE" && !j.synced && j.waitUntil && now.toISOString() > j.waitUntil) return
  const told = new Set(j.told ?? [])
  let ok = false
  try {
    if (status !== "ACTIVE") return
    await store.upsertAccount({ userId: user.id, provider: `outlook:${j.account}`, externalId: j.account })
    const r = await outlookSync(user.id, j.account, now, o)
    if (!j.synced) await messenger.send(user.phone, `Outlook is synced: ${r.emailed} people you've emailed, ${r.met} you've met. I'll keep it up to date.`).catch(() => undefined)
    ok = true
    for (const ev of r.upcoming.filter((e) => !told.has(e.url)).slice(0, 1)) { told.add(ev.url); await tellAboutEvent(store, user, ev.url, now, messenger) }
  } catch (e) { console.warn(`[outlook] ${String(e).slice(0, 160)}`) } finally {
    if (!syncOff(user.id, "outlook")) await store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + RESYNC_MS).toISOString(), payload: { outlook: { ...j, synced: j.synced || ok, told: [...told] } } satisfies OutlookJob })
  }
}

export const CONNECT_OUTLOOK = /^\s*(please\s+)?(connect|link|sync|add)\s+(my\s+)?(outlook|microsoft|hotmail|office ?365)\b/i

/** "connect outlook" by text, or option 2 in the offer: a Composio link and the sync job. */
export async function startOutlookConnect(store: LiveStore, user: UserRow, now: Date, o: ComposioOptions = {}): Promise<string> {
  if (!composioOn(o)) return turnedOff("Outlook")
  cacheSet("sync-off", `${user.id}:outlook`, null, 1)
  const link = await connectLink(user.id, "outlook", o, `${publicUrl()}/connected?app=outlook`)
  await store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + 60_000).toISOString(), payload: { outlook: { account: link.accountId, waitUntil: new Date(now.getTime() + 20 * 60_000).toISOString() } } satisfies OutlookJob })
  return `Let's connect Outlook, so I can find the people you actually know. I only look at who you email and meet (names and dates), never what you wrote.\nTap to connect:\n${link.url}\nI'll text you as soon as it's synced.`
}
