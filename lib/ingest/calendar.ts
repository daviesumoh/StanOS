// Calendars as iCalendar (.ics): a Google Calendar export, an Outlook export, or invite files.
// People you've actually met beat people you follow, so past meetings become met_count.

import type { Contact } from "./types.ts"
import { contact } from "./types.ts"
import { email, later, zonedToUtc } from "./util.ts"

export interface IcsPerson { email: string; name: string | null; partstat: string | null }
export interface IcsEvent {
  uid: string | null
  summary: string | null
  start: string | null // ISO
  end: string | null
  location: string | null
  description: string | null
  url: string | null
  status: string | null
  organizer: IcsPerson | null
  attendees: IcsPerson[]
}

/**
 * 20261120T150000Z (UTC), 20261120T150000 with a TZID param (local time in that zone),
 * 20261120T150000 floating (read as UTC), or a date 20261120.
 */
function icsDate(v: string | undefined, params = ""): string | null {
  const m = v?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!m) return null
  const tz = params.match(/;TZID=("?)([^;:"]+)\1/i)?.[2]
  if (tz && m[4] && !m[7]) return zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], tz)
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))).toISOString()
}

function text(v: string) {
  return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1")
}

function person(params: string, value: string): IcsPerson | null {
  const e = email(value)
  if (!e) return null
  const cn = params.match(/;CN=("([^"]*)"|[^;:]*)/i)
  const ps = params.match(/;PARTSTAT=([^;:]*)/i)
  const name = (cn?.[2] ?? cn?.[1] ?? "").trim()
  return { email: e, name: name && !name.includes("@") ? name : null, partstat: ps?.[1]?.toUpperCase() ?? null }
}

export function parseIcs(ics: string): IcsEvent[] {
  const lines = ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)
  const out: IcsEvent[] = []
  let ev: IcsEvent | null = null
  let depth = 0 // skip VALARM etc. nested in VEVENT
  for (const line of lines) {
    const i = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/) // first colon outside quotes
    if (i < 0) continue
    const head = line.slice(0, i), value = line.slice(i + 1)
    const key = head.split(";")[0].toUpperCase()
    if (key === "BEGIN") {
      if (value.toUpperCase() === "VEVENT") { ev = { uid: null, summary: null, start: null, end: null, location: null, description: null, url: null, status: null, organizer: null, attendees: [] }; depth = 0 }
      else if (ev) depth++
      continue
    }
    if (key === "END") {
      if (value.toUpperCase() === "VEVENT" && ev) { out.push(ev); ev = null }
      else if (ev) depth--
      continue
    }
    if (!ev || depth > 0) continue
    if (key === "UID") ev.uid = value
    else if (key === "SUMMARY") ev.summary = text(value)
    else if (key === "DTSTART") ev.start = icsDate(value, head)
    else if (key === "DTEND") ev.end = icsDate(value, head)
    else if (key === "LOCATION") ev.location = text(value)
    else if (key === "DESCRIPTION") ev.description = text(value)
    else if (key === "URL") ev.url = value
    else if (key === "STATUS") ev.status = value.toUpperCase()
    else if (key === "ORGANIZER") ev.organizer = person(head, value)
    else if (key === "ATTENDEE") { const p = person(head, value); if (p) ev.attendees.push(p) }
  }
  return out
}

export interface CalendarOptions {
  self: string[] // the user's emails
  now?: Date
  /** Meetings bigger than this say little about any one person (all-hands, webinars). */
  maxPeople?: number
}

/** Past meetings → people met, with counts. Declined and cancelled meetings don't count. */
export function calendarContacts(events: IcsEvent[], o: CalendarOptions): Contact[] {
  const self = new Set(o.self.map((e) => e.toLowerCase()))
  const now = (o.now ?? new Date()).toISOString()
  const max = o.maxPeople ?? 8
  const seen = new Set<string>()
  const met = new Map<string, Contact>()
  for (const ev of events) {
    if (!ev.start || ev.start > now || ev.status === "CANCELLED") continue
    if (ev.uid) { if (seen.has(ev.uid + ev.start)) continue; seen.add(ev.uid + ev.start) } // recurring copies
    const people = [...ev.attendees, ...(ev.organizer ? [ev.organizer] : [])]
    const mine = people.find((p) => self.has(p.email))
    if (mine?.partstat === "DECLINED") continue
    const others = [...new Map(people.filter((p) => !self.has(p.email) && p.partstat !== "DECLINED").map((p) => [p.email, p])).values()]
    if (others.length === 0 || others.length + 1 > max) continue
    for (const p of others) {
      if (/resource\.calendar\.google\.com$|^(noreply|no-reply)@/.test(p.email)) continue
      const c = met.get(p.email) ?? contact("calendar", { name: p.name, emails: [p.email], met_count: 0 })
      c.met_count = (c.met_count ?? 0) + 1
      c.last_met_at = later(c.last_met_at, ev.start)
      if (!c.name && p.name) c.name = p.name
      met.set(p.email, c)
    }
  }
  return [...met.values()]
}

const EVENT_URL = /https?:\/\/(?:www\.)?(?:lu\.ma|luma\.com|eventbrite\.[a-z.]+|partiful\.com|meetup\.com|posh\.vip)\/[^\s"<>)]+/gi

/** Upcoming events that link to an event page, so StanOS can offer "want me to see who's going?". */
export function upcomingEventLinks(events: IcsEvent[], now = new Date(), days = 14): { summary: string | null; start: string; url: string }[] {
  const from = now.toISOString(), to = new Date(now.getTime() + days * 86_400_000).toISOString()
  const out = new Map<string, { summary: string | null; start: string; url: string }>()
  for (const ev of events) {
    if (!ev.start || ev.start < from || ev.start > to || ev.status === "CANCELLED") continue
    for (const u of `${ev.url ?? ""} ${ev.location ?? ""} ${ev.description ?? ""}`.match(EVENT_URL) ?? []) {
      const url = u.replace(/[.,]+$/, "")
      if (!out.has(url)) out.set(url, { summary: ev.summary, start: ev.start, url })
    }
  }
  return [...out.values()].sort((a, b) => a.start.localeCompare(b.start))
}
