/** Tool contract for issue #2 task 2. No tool takes a user id; the server adds the sender. */

export type Platform = "instagram" | "x" | "linkedin" | "tiktok"

export type Person = {
  id: string
  name: string | null
  bio: string | null
  city: string | null
  org: string | null
  role: string | null
  handles: Array<{ platform: Platform; handle: string; followers: number | null; platform_user_id: string | null }>
  is_user: boolean
  /** my_network only: how the sender knows them (their own data, so it's theirs to see). */
  tie?: { topics?: string[]; label?: string | null; sources: string[]; email_domain: string | null; email_count: number; last_email_at: string | null; dm_count?: number; last_dm_at?: string | null; met_count: number; last_met_at: string | null; i_follow: boolean; follows_me: boolean }
}

export type ToolContext = {
  userId: string
  /** Clock for time-dependent tools (DM recency, cooldowns). Defaults to now. */
  now?: Date
}

export type SearchPeopleInput = {
  query: string
  filters?: {
    city?: string
    followers_min?: number
    followers_max?: number
    posted_within_days?: number
    platform?: Platform
  }
}

export type LookupPersonInput = {
  name?: string
  handle?: string
  org?: string
  role?: string
}

export type MyNetworkInput = {
  filter?: { city?: string; platform?: Platform }
  /** Only people whose topics, relationship label, bio, role or company mention this. */
  about?: string
  /** "recent" (default): latest email or meeting first; "strongest": most emails, meetings and mutual follows. */
  sort?: "recent" | "strongest"
  limit?: number
}

export type FindPathsInput = {
  target_ids: string[]
}

export type PathIntro = {
  intro_id: string
  friend_id: string | null
  target_id: string
  score: number
  reason: string
  /** The four ranking factors at proposal time (intros.signals), for fitting point values. */
  signals?: IntroSignals
  /** Tracked-link code for Stan sale attribution (intros.link_code). */
  link_code?: string
  /** Two hops: friend_id asks via_id, who knows the target (lib/intros/via.ts). */
  via_id?: string | null
  /** The via's first name, for the proposal ("Want me to ask Ben to ask Cleo?"). */
  via?: string
}

export type IntroSignals = { user_friend: number; friend_target: number; availability: number; yes_rate: number }

export type LoadEventInput = {
  url?: string
  images?: string[]
}

export type ReadLoggedInPageInput = {
  site: string
  playbook: "get_mutuals_linkedin" | "read_guest_list" | "followed_by"
}

export type Offering = {
  id: string
  title: string
  type: string
  price_cents: number
  url: string
}

export type SendAskInput = {
  intro_id: string
  to: "friend" | "target"
  draft: string
}

export type OpenIntroInput = {
  intro_id: string
}

export type RecordOutcomeInput = {
  intro_id: string
  outcome: "connected" | "declined"
}

export type ToolInput = {
  search_people: SearchPeopleInput
  lookup_person: LookupPersonInput
  my_network: MyNetworkInput
  find_paths: FindPathsInput
  load_event: LoadEventInput
  read_logged_in_page: ReadLoggedInPageInput
  get_offerings: Record<string, never>
  send_ask: SendAskInput
  open_intro: OpenIntroInput
  record_outcome: RecordOutcomeInput
}

export type ToolOutput = {
  search_people: { people: Person[] }
  lookup_person: { people: Person[] }
  my_network: { people: Person[] }
  /** scraping: targets whose following list is still being fetched; StanOS texts back after. */
  find_paths: { intros: PathIntro[]; scraping?: string[] }
  load_event: { event_id: string; title: string; attendee_ids: string[] }
  read_logged_in_page: { ok: false; reason: "not_connected" }
  get_offerings: { offerings: Offering[] }
  send_ask: { channel: "imessage" | "x_dm" | "manual"; sent: boolean }
  open_intro: { channel: "imessage" | "manual"; chat_id: string | null }
  record_outcome: { ok: boolean }
}

export type ToolName = keyof ToolInput

export const TOOL_NAMES = [
  "search_people",
  "lookup_person",
  "my_network",
  "find_paths",
  "load_event",
  "read_logged_in_page",
  "get_offerings",
  "send_ask",
  "open_intro",
  "record_outcome",
] as const satisfies readonly ToolName[]
