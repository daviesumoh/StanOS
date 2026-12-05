import type { Contact } from "./types.ts"

/** One event read from a public page or feed. Guests are whoever the page shows publicly. */
export interface EventPage {
  site: "luma" | "eventbrite" | "partiful" | "meetup"
  id: string | null
  title: string
  url: string | null
  start_at: string | null
  end_at: string | null
  timezone: string | null
  place: string | null
  hosts: Contact[]
  guests: Contact[]
  /** Total registered, when the page says. Usually more than `guests`. */
  guest_count: number | null
  /** Whether guests may see the list (Luma's setting). Null when the page doesn't say. */
  show_guest_list: boolean | null
}
