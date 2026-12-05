// Ingestion (issue #1 tasks 3, 4, 8). Every parser turns one source into Contact rows in the
// same shape; merge.ts joins them into one person per real person and one connection each.
//
// Parsers are pure: they read through a Files handle (an unzipped export, or test fixtures)
// and never touch the network or the database.

export type Platform =
  | "instagram" | "x" | "linkedin" | "tiktok" | "facebook" | "snapchat" | "telegram"
  | "whatsapp" | "discord" | "bluesky" | "github" | "mastodon" | "youtube" | "threads" | "luma"

/** Where a fact came from. Matches connections.sources (see docs/4-ingestion.md). */
export type Source =
  | "ig_export" | "fb_export" | "linkedin" | "contacts" | "calendar" | "gmail" | "x_export"
  | "tiktok_export" | "snapchat_export" | "telegram_export" | "whatsapp_export"
  | "discord_export" | "bluesky" | "github" | "mastodon" | "event" | "screenshot" | "browser" | "manual"

export interface Handle { platform: Platform; handle: string }

/** One person as one source sees them, plus how the user is tied to them. */
export interface Contact {
  source: Source
  name: string | null
  handles: Handle[]
  emails: string[]
  phones: string[] // E.164
  org?: string | null
  role?: string | null
  /** Follow graph on the source platform. */
  i_follow?: boolean
  follows_me?: boolean
  /** Direct messages both ways, any platform. */
  dm_count?: number
  last_dm_at?: string | null
  comment_count?: number
  like_count?: number
  /** Meetings and events attended together (calendar). */
  met_count?: number
  last_met_at?: string | null
  /** Emails exchanged (mbox). */
  email_count?: number
  last_email_at?: string | null
  /** When the platform says they became connected (LinkedIn, Facebook friends). */
  connected_on?: string | null
}

/** A read-only view of an unzipped export. Paths use "/" and are relative to its root. */
export interface Files {
  list(): string[]
  read(path: string): string
}

export function memoryFiles(files: Record<string, string>): Files {
  return { list: () => Object.keys(files), read: (p) => files[p] ?? "" }
}

export function contact(source: Source, init: Partial<Contact> = {}): Contact {
  return { source, name: null, handles: [], emails: [], phones: [], ...init }
}
