// Meetup public event pages. JSON-LD gives the event, venue and group; the embedded Apollo
// state adds the event hosts' names and the RSVP count. The attendee list needs a signed-in
// member (lib/ingest/browser) or a screenshot.

import type { EventPage } from "./event-types.ts"
import { isoOrNull, ldEvent, ldParties, ldPlace, meta, nextData } from "./html.ts"
import { contact } from "./types.ts"

export function parseMeetupPage(html: string, url: string | null = null): EventPage | null {
  const ld = ldEvent(html)
  const apollo: Record<string, any> = nextData(html)?.props?.pageProps?.__APOLLO_STATE__ ?? {}
  const ev = Object.entries(apollo).find(([k]) => k.startsWith("Event:"))?.[1]
  const title = ev?.title ?? ld?.name ?? meta(html)["og:title"]
  if (!title) return null

  const deref = (x: any) => (x && x.__ref ? apollo[x.__ref] : x)
  const hostNames: string[] = (ev?.eventHosts ?? [])
    .map(deref)
    .map((h: any) => h?.name ?? deref(h?.member)?.name)
    .filter(Boolean)
  const names = hostNames.length ? hostNames : ldParties(ld?.organizer).map((p) => p.name)
  const yes = ev && Object.entries(ev).find(([k]) => k.startsWith("rsvps(") && k.includes('"YES"'))?.[1]

  return {
    site: "meetup",
    id: ev?.id ?? String(url ?? ld?.url ?? "").match(/\/events\/(\d+)/)?.[1] ?? null,
    title,
    url: ev?.eventUrl ?? ld?.url ?? url,
    start_at: isoOrNull(ev?.dateTime ?? ld?.startDate),
    end_at: isoOrNull(ev?.endTime ?? ld?.endDate),
    timezone: null,
    place: (() => {
      const v = deref(ev?.venue)
      return v?.name ? [v.name, v.address, v.city].filter(Boolean).join(", ") : ldPlace(ld?.location)
    })(),
    hosts: [...new Set(names)].map((name) => contact("event", { name })),
    guests: [],
    guest_count: typeof yes?.totalCount === "number" ? yes.totalCount : null,
    show_guest_list: null,
  }
}
