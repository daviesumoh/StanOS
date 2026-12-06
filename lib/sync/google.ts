// Live Google sync through Composio: Gmail (headers only), Calendar and Google Contacts become
// the user's connections, through the same parsers as the .mbox and .ics imports.
//
// - Gmail: messages the user sent in the last year (up to 300), From/To/Cc/Date only, turned
//   into mbox headers for parseMbox: people the user wrote to, 5 recipients or fewer.
// - Calendar: primary calendar, a year back to two weeks ahead, through calendarContacts
//   (meetings of 8 or fewer) and upcomingEventLinks (event pages for "see who's going?").
// - Contacts: Google People API (in the Gmail connection's default scopes): names, emails and
//   phone numbers, which is how StanOS can text a friend.

import { DAY, remember } from "@/lib/cache"
import { calendarContacts, upcomingEventLinks, type IcsEvent, type IcsPerson } from "@/lib/ingest/calendar.ts"
import { parseMbox } from "@/lib/ingest/mbox.ts"
import { personId } from "@/lib/ingest/merge.ts"
import type { Contact } from "@/lib/ingest/types.ts"
import { e164, normName } from "@/lib/ingest/util.ts"
import { getStore } from "@/lib/db/memory"
import { addConnection, addPerson, network, updatePerson, type NetHandle, type NetPerson } from "@/lib/tools/network-data"
import { proxyGet, type ComposioOptions } from "./composio"

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
const CAL = "https://www.googleapis.com/calendar/v3"
const PEOPLE = "https://people.googleapis.com/v1"

export interface GoogleAccounts { gmail?: string; calendar?: string }
export interface SyncResult { emailed: number; met: number; contacts: number; upcoming: { summary: string | null; start: string; url: string }[]; errors: string[] }

/** Runs `fn` over items, `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  let i = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]) } }))
  return out
}

export async function gmailContacts(userId: string, account: string, o: ComposioOptions & { max?: number } = {}): Promise<{ self: string; contacts: Contact[] }> {
  const profile = await proxyGet<{ emailAddress: string }>(userId, account, `${GMAIL}/profile`, {}, o)
  const ids: string[] = []
  let pageToken: string | undefined
  do {
    const page = await proxyGet<{ messages?: { id: string }[]; nextPageToken?: string }>(userId, account, `${GMAIL}/messages`, { q: "in:sent newer_than:1y", maxResults: 100, pageToken }, o)
    ids.push(...(page.messages ?? []).map((m) => m.id))
    pageToken = page.nextPageToken
  } while (pageToken && ids.length < (o.max ?? 300))
  // A message's headers never change, so each is fetched once (cached 60 days): a re-sync only
  // fetches mail sent since the last one.
  type Msg = { payload?: { headers?: { name: string; value: string }[] } }
  const msgs = await pool(ids.slice(0, o.max ?? 300), 8, (id) =>
    remember<Msg>("gmail:headers", `${account}:${id}`, 60 * DAY, async () => {
      const m = await proxyGet<Msg>(userId, account, `${GMAIL}/messages/${id}`, { format: "metadata" }, o)
      // Keep only the four headers we use; nothing else is stored.
      return { payload: { headers: (m.payload?.headers ?? []).filter((h) => /^(from|to|cc|date)$/i.test(h.name)) } }
    }).catch(() => null))
  // Headers only, as mbox entries, so the .mbox import's rules apply unchanged.
  const lines: string[] = []
  for (const m of msgs) {
    const hs = (m?.payload?.headers ?? []).filter((h) => /^(from|to|cc|date)$/i.test(h.name))
    if (!hs.length) continue
    lines.push("From gmail-sync", ...hs.map((h) => `${h.name}: ${h.value.replace(/\r?\n/g, " ")}`), "")
  }
  return { self: profile.emailAddress.toLowerCase(), contacts: parseMbox(lines, [profile.emailAddress]) }
}

type GEvent = {
  id?: string; status?: string; summary?: string; location?: string; description?: string; htmlLink?: string
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }
  organizer?: { email?: string; displayName?: string; self?: boolean }
  attendees?: { email?: string; displayName?: string; responseStatus?: string; self?: boolean; resource?: boolean }[]
}
const PARTSTAT: Record<string, string> = { accepted: "ACCEPTED", declined: "DECLINED", tentative: "TENTATIVE", needsAction: "NEEDS-ACTION" }
const when = (t?: { dateTime?: string; date?: string }) => (t?.dateTime ? new Date(t.dateTime).toISOString() : t?.date ? new Date(`${t.date}T00:00:00Z`).toISOString() : null)

/** Google Calendar events as the .ics parser's events. */
export function toIcsEvents(items: GEvent[]): { events: IcsEvent[]; self: string[] } {
  const self = new Set<string>()
  const events = items.map((e) => {
    const person = (p: { email?: string; displayName?: string; responseStatus?: string; self?: boolean }): IcsPerson | null => {
      if (!p.email) return null
      if (p.self) self.add(p.email.toLowerCase())
      return { email: p.email.toLowerCase(), name: p.displayName ?? null, partstat: p.responseStatus ? PARTSTAT[p.responseStatus] ?? null : null }
    }
    return {
      uid: e.id ?? null, summary: e.summary ?? null, start: when(e.start), end: when(e.end), location: e.location ?? null,
      description: e.description ?? null, url: null, status: e.status === "cancelled" ? "CANCELLED" : (e.status ?? "").toUpperCase() || null,
      organizer: e.organizer ? person(e.organizer) : null,
      attendees: (e.attendees ?? []).filter((a) => !a.resource).map(person).filter((p): p is IcsPerson => Boolean(p)),
    }
  })
  return { events, self: [...self] }
}

export async function calendarSync(userId: string, account: string, now: Date, o: ComposioOptions = {}) {
  // Every calendar the user shows in Google Calendar (work, shared team calendars…), not just
  // primary. Holiday and birthday calendars have no attendees, so they add nothing.
  const list = await proxyGet<{ items?: { id: string; selected?: boolean; primary?: boolean; accessRole?: string }[] }>(userId, account, `${CAL}/users/me/calendarList`, { minAccessRole: "reader" }, o).catch(() => ({ items: [] }))
  // Calendars they own (work, side projects), not coworkers' calendars they overlay: on those
  // they're not in the meetings.
  const ids = [...new Set(["primary", ...(list.items ?? []).filter((c) => c.selected && !c.primary && c.accessRole === "owner" && !/holiday|#contacts@|#weeknum/i.test(c.id)).map((c) => c.id)])].slice(0, 10)
  const items: GEvent[] = []
  let failed = 0
  for (const id of ids) {
    let pageToken: string | undefined
    do {
      const page = await proxyGet<{ items?: GEvent[]; nextPageToken?: string }>(userId, account, `${CAL}/calendars/${encodeURIComponent(id)}/events`, {
        timeMin: new Date(now.getTime() - 365 * 86_400_000).toISOString(), timeMax: new Date(now.getTime() + 14 * 86_400_000).toISOString(),
        singleEvents: "true", orderBy: "startTime", maxResults: 2500, pageToken,
      }, o).catch(() => { failed++; return { items: [] as GEvent[], nextPageToken: undefined } })
      items.push(...(page.items ?? []))
      pageToken = page.nextPageToken
    } while (pageToken && items.length < 5000)
  }
  if (failed && !items.length) throw new Error("couldn't read any calendar")
  const { events, self } = toIcsEvents(items)
  return { contacts: calendarContacts(events, { self, now }), upcoming: upcomingEventLinks(events, now, 2), self }
}

export async function googleContacts(userId: string, account: string, o: ComposioOptions = {}): Promise<Contact[]> {
  type P = { names?: { displayName?: string }[]; emailAddresses?: { value?: string }[]; phoneNumbers?: { value?: string; canonicalForm?: string }[] }
  const out: Contact[] = []
  let pageToken: string | undefined
  do {
    const page = await proxyGet<{ connections?: P[]; nextPageToken?: string }>(userId, account, `${PEOPLE}/people/me/connections`, { personFields: "names,emailAddresses,phoneNumbers", pageSize: 1000, pageToken }, o)
    for (const p of page.connections ?? []) {
      const phones = (p.phoneNumbers ?? []).map((x) => e164(x.canonicalForm ?? x.value ?? "")).filter((x): x is string => Boolean(x))
      const emails = (p.emailAddresses ?? []).map((x) => x.value?.toLowerCase()).filter((x): x is string => Boolean(x))
      const name = p.names?.[0]?.displayName ?? null
      if (name || phones.length || emails.length) out.push({ source: "contacts", name, handles: [], emails, phones })
    }
    pageToken = page.nextPageToken
  } while (pageToken && out.length < 5000)
  return out
}

/** A synced contact as a network person: by email, then phone, then full name; else added. */
const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|hey|fastmail|zoho|yandex|qq|163|rogers|bell|sympatico|shaw|telus|comcast|verizon|att|sbcglobal)\./i

/** "maya@glossier.com" → "Glossier". Null for personal mail and school or gov domains. */
export function orgFromEmail(email: string | undefined): string | null {
  const domain = email?.split("@")[1]?.toLowerCase()
  if (!domain || FREE_MAIL.test(domain) || /\.(edu|gov|ac\.[a-z]{2})$/.test(domain)) return null
  const parts = domain.split(".")
  const name = parts.length > 2 && parts.at(-2)!.length <= 3 ? parts.at(-3)! : parts.at(-2)!
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : null
}

/**
 * The person for a contact. An email or phone matches only a StanOS user's own (they vouch for
 * it) or this user's own earlier contacts: never another user's contacts, whose private details
 * would otherwise attach to this user's person (same rule as #78 for the Postgres import).
 */
function personFor(c: Contact, userId: string): string {
  const mine = new Set(network.connections.filter((x) => x.user_id === userId).map((x) => x.person_id))
  for (const e of c.emails) {
    const user = network.users.find((u) => u.phone?.toLowerCase() === e)
    if (user) return user.person_id
    const p = network.handles.find((h) => h.platform === "email" && h.handle === e && mine.has(h.person_id))
    if (p) return p.person_id
  }
  for (const ph of c.phones) {
    const hit = network.users.find((u) => u.phone === ph) ?? network.connections.find((x) => x.user_id === userId && x.phone === ph)
    if (hit) return hit.person_id
  }
  // No matching on name alone: two different Sam Lees would share private email and meeting
  // counts. Without an email or phone in common, it's a new person.
  const full = normName(c.name ?? "")
  // Per user: two users' contacts with the same email are two people until a user vouches.
  const key = `${userId}:${c.emails[0] ? `email:${c.emails[0]}` : c.phones[0] ? `phone:${c.phones[0]}` : `name:${full}`}`
  const id = personId(key)
  addPerson({ id, name: c.name, bio: null, city: null, followers: null, org: c.org ?? orgFromEmail(c.emails[0]), role: c.role ?? null, refreshed_at: new Date().toISOString() } as unknown as NetPerson,
    c.emails.map((e) => ({ platform: "email", handle: e, person_id: id, url: null }) as unknown as NetHandle))
  return id
}

/** Saves contacts as the user's ties (matched by email or phone, never by name alone). */
export function saveContacts(userId: string, self: Set<string>, rows: Contact[], source: string): number {
  return write(userId, self, rows, source)
}

function write(userId: string, self: Set<string>, rows: Contact[], source: string): number {
  let n = 0
  for (const c of rows) {
    if (c.emails.some((e) => self.has(e))) continue
    const id = personFor(c, userId)
    // A company from this user's private card or email domain fills only this user's own record
    // of the person, never a StanOS user's own (public) profile. Logged, so restarts keep it.
    const p = network.people.find((x) => x.id === id) as { org?: string | null } | undefined
    const org = c.org ?? orgFromEmail(c.emails[0])
    if (p && !p.org && org && !network.users.some((u) => u.person_id === id) && !getStore().findUserByPersonId(id)) updatePerson(id, { org })
    addConnection({
      user_id: userId, person_id: id, source, phone: c.phones[0] ?? null,
      email_count: c.email_count, last_email_at: c.last_email_at, met_count: c.met_count, last_met_at: c.last_met_at,
      ...(() => {
        const x = c as Contact & { dm_count?: number; last_dm_at?: string | null; topics?: string[]; label?: string | null }
        return { dm_count: x.dm_count, last_dm_at: x.last_dm_at, topics: x.topics, label: x.label }
      })(),
    })
    n++
  }
  return n
}

/** One full sync for a user. Each part fails on its own, so a missing scope doesn't stop the rest. */
export async function syncGoogle(userId: string, accounts: GoogleAccounts, now = new Date(), o: ComposioOptions = {}): Promise<SyncResult> {
  const r: SyncResult = { emailed: 0, met: 0, contacts: 0, upcoming: [], errors: [] }
  const self = new Set<string>()
  if (accounts.gmail) {
    try { const g = await gmailContacts(userId, accounts.gmail, o); self.add(g.self); r.emailed = write(userId, self, g.contacts, "gmail") } catch (e) { r.errors.push(`gmail: ${(e as Error).message}`) }
    try { r.contacts = write(userId, self, await googleContacts(userId, accounts.gmail, o), "contacts") } catch (e) { r.errors.push(`contacts: ${(e as Error).message}`) }
  }
  if (accounts.calendar) {
    try { const c = await calendarSync(userId, accounts.calendar, now, o); c.self.forEach((s) => self.add(s)); r.met = write(userId, self, c.contacts, "calendar"); r.upcoming = c.upcoming } catch (e) { r.errors.push(`calendar: ${(e as Error).message}`) }
  }
  return r
}
