// Luma (issue #1 task 9). A public event page embeds the event, its hosts, up to about ten
// "featured" guests with their social handles, and the guest count. That's everything an
// anonymous visitor sees; the full list needs the host's API key, the user's signed-in
// browser (lib/ingest/browser), or a screenshot (lib/ingest/screenshot).
//
// Luma calendars also publish an iCal feed, which lists their events (no guests).

import type { EventPage } from "./event-types.ts"
import { isoOrNull, nextData } from "./html.ts"
import type { Contact, Handle } from "./types.ts"
import { handle, handleFromUrl, zonedToUtc } from "./util.ts"
import { contact } from "./types.ts"

interface LumaUser {
  name?: string | null
  first_name?: string | null
  last_name?: string | null
  bio_short?: string | null
  username?: string | null
  instagram_handle?: string | null
  twitter_handle?: string | null
  linkedin_handle?: string | null
  tiktok_handle?: string | null
  youtube_handle?: string | null
  website?: string | null
}

export function lumaHandles(u: LumaUser): Handle[] {
  const out: Handle[] = []
  const add = (platform: Handle["platform"], raw: string | null | undefined) => {
    if (!raw) return
    // Organisations list their company page ("/company/x"); that's not a person's profile.
    if (/(^|\/)company\//i.test(raw)) return
    // Values are bare handles, but sometimes "/in/x" (LinkedIn) or a full URL.
    const fromUrl = /[/.]/.test(raw) ? handleFromUrl(raw.startsWith("/") ? `linkedin.com${raw}` : raw) : null
    const h = fromUrl?.handle ?? handle(raw.replace(/^\/?(in|@)\//, ""))
    if (h && !out.some((x) => x.platform === platform && x.handle === h)) out.push({ platform, handle: h })
  }
  add("instagram", u.instagram_handle)
  add("x", u.twitter_handle)
  add("linkedin", u.linkedin_handle)
  add("tiktok", u.tiktok_handle)
  add("youtube", u.youtube_handle)
  add("luma", u.username)
  const site = u.website ? handleFromUrl(u.website) : null
  if (site && !out.some((x) => x.platform === site.platform)) out.push(site)
  return out
}

export function lumaContact(u: LumaUser): Contact {
  const name = (u.name || [u.first_name, u.last_name].filter(Boolean).join(" ")).trim() || null
  return contact("event", { name, handles: lumaHandles(u), role: u.bio_short?.trim() || null })
}

/** Parses a public lu.ma / luma.com event page. Null if it isn't one. */
export function parseLumaPage(html: string, url: string | null = null): EventPage | null {
  const data = nextData(html)?.props?.pageProps?.initialData?.data
  const ev = data?.event
  if (!ev?.name) return null
  const users = (xs: unknown): LumaUser[] => (Array.isArray(xs) ? xs : [])
  const hosts = users(data.hosts).map(lumaContact)
  // A featured guest who is also a host is listed twice; match on Luma's user id, and only fall
  // back to the name when there's no id (two different people can share a name).
  const idOf = (u: LumaUser) => (u as { api_id?: string }).api_id
  const hostIds = new Set(users(data.hosts).map(idOf).filter(Boolean))
  const hostNames = new Set(hosts.map((h) => h.name))
  const isHost = (u: LumaUser) => (idOf(u) && hostIds.size ? hostIds.has(idOf(u)) : hostNames.has(lumaContact(u).name))
  return {
    site: "luma",
    id: ev.api_id ?? null,
    title: ev.name,
    url: url ?? (ev.url ? `https://luma.com/${ev.url}` : null),
    start_at: isoOrNull(ev.start_at),
    end_at: isoOrNull(ev.end_at),
    timezone: ev.timezone ?? null,
    place: ev.geo_address_info?.full_address ?? ev.geo_address_info?.city_state ?? null,
    hosts,
    guests: users(data.featured_guests).filter((u) => !isHost(u)).map(lumaContact),
    guest_count: typeof data.guest_count === "number" ? data.guest_count : null,
    show_guest_list: typeof ev.show_guest_list === "boolean" ? ev.show_guest_list : null,
  }
}

// --- iCal ------------------------------------------------------------------------------------

export interface IcsEvent {
  uid: string | null
  summary: string
  start_at: string | null
  end_at: string | null
  url: string | null
  location: string | null
  description: string | null
}

/** "20261205T160000Z", "20261205" or, with a TZID param, local time in that zone → ISO. */
function icsDate(v: string | undefined, params = ""): string | null {
  const m = v?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!m) return null
  const [, y, mo, d, h = "00", mi = "00", s = "00", z] = m
  const tz = params.match(/;TZID=("?)([^;:"]+)\1/i)?.[2]
  if (tz && m[4] && !z) return zonedToUtc(+y, +mo, +d, +h, +mi, +s, tz)
  return new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}Z`).toISOString()
}

const unescape = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1")

/** Minimal iCal reader for event feeds: unfolds lines, reads VEVENT basics. */
export function parseIcsFeed(text: string): IcsEvent[] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n")
  const out: IcsEvent[] = []
  let cur: Record<string, string> | null = null
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") cur = {}
    else if (line === "END:VEVENT" && cur) {
      out.push({
        uid: cur.UID ?? null,
        summary: unescape(cur.SUMMARY ?? ""),
        start_at: icsDate(cur.DTSTART, cur["DTSTART;PARAMS"]),
        end_at: icsDate(cur.DTEND, cur["DTEND;PARAMS"]),
        url: cur.URL ?? unescape(cur.DESCRIPTION ?? "").match(/https?:\/\/(?:lu\.ma|luma\.com)\/[A-Za-z0-9-]+/)?.[0] ?? null,
        location: cur.LOCATION ? unescape(cur.LOCATION) : null,
        description: cur.DESCRIPTION ? unescape(cur.DESCRIPTION) : null,
      })
      cur = null
    } else if (cur) {
      const i = line.indexOf(":")
      if (i > 0) {
        const head = line.slice(0, i), key = head.split(";")[0].toUpperCase()
        cur[key] = line.slice(i + 1)
        cur[`${key};PARAMS`] = head.slice(key.length)
      }
    }
  }
  return out
}

/** Luma calendar pages offer "Subscribe" iCal at api.lu.ma/ics/get?entity=calendar&id=<cal-id>. */
export function lumaCalendarFeedUrl(calendarApiId: string): string {
  return `https://api.lu.ma/ics/get?entity=calendar&id=${encodeURIComponent(calendarApiId)}`
}
