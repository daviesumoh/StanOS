// Eventbrite public event pages. JSON-LD gives the event, venue and organizer (name + profile
// URL). Attendees are never public: only the organizer's own API token can list them.

import type { EventPage } from "./event-types.ts"
import { isoOrNull, ldEvent, ldParties, ldPlace, meta } from "./html.ts"
import { contact } from "./types.ts"

export function parseEventbritePage(html: string, url: string | null = null): EventPage | null {
  const ev = ldEvent(html)
  const m = meta(html)
  const title = ev?.name ?? m["og:title"]
  if (!title) return null
  const pageUrl = ev?.url ?? m["og:url"] ?? url
  return {
    site: "eventbrite",
    id: String(pageUrl ?? "").match(/-(\d{6,})(?:[/?#]|$)/)?.[1] ?? null,
    title,
    url: pageUrl ?? null,
    start_at: isoOrNull(ev?.startDate),
    end_at: isoOrNull(ev?.endDate),
    timezone: null,
    place: ldPlace(ev?.location),
    hosts: [...ldParties(ev?.organizer), ...ldParties(ev?.performer)].map((p) => contact("event", { name: p.name })),
    guests: [],
    guest_count: null,
    show_guest_list: false,
  }
}
