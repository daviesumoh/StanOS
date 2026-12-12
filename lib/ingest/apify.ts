// Apify: paid scrapers for what no free source gives, chiefly who a *target* follows on
// Instagram, TikTok and X (issue #1 task 5). Free plan: $5 of usage a month, no card.
// See docs/4-ingestion.md for actor choice, prices and the login caveat on Instagram.
//
// One call per list: POST /v2/acts/{actor}/run-sync-get-dataset-items runs the actor and
// returns its rows (300 s limit). Every call carries maxTotalChargeUsd so a run can't
// overspend. Actor ids and field names live in ACTORS, so swapping a broken actor is a
// one-line change. Field names are the vendors' documented ones and are read defensively.

import type { Fetch, FollowingList, Profile } from "./public-graph.ts"
import type { Platform } from "./types.ts"
import { handle as norm } from "./util.ts"
import { paidKey } from "@/lib/paid"

export interface ApifyOptions {
  token?: string // APIFY_TOKEN
  fetch?: Fetch & ((url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => ReturnType<Fetch>)
  /** Hard cap per run, in USD. Default $0.50. */
  maxChargeUsd?: number
  timeoutSecs?: number
}

type Row = Record<string, unknown>

interface FollowingActor {
  id: string
  input: (handle: string, limit: number) => Row
  /** Row → the account the target follows. */
  row: (r: Row) => { handle: string; platform_user_id: string; name: string | null } | null
}

const str = (v: unknown) => (typeof v === "string" && v ? v : null)
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null)

export const ACTORS = {
  following: {
    // ~$0.50 / 1,000 rows; claims no login. Verify on one account before relying on it.
    instagram: {
      id: "publicsignallabs~instagram-following",
      input: (h, limit) => ({ Account: [h], resultsLimit: Math.max(25, limit) }),
      row: (r) => { const h = str(r.username); return h ? { handle: norm(h), platform_user_id: String(r.id ?? r.pk ?? ""), name: str(r.full_name) } : null },
    },
    // $1.00 / 1,000; Apify-maintained.
    tiktok: {
      id: "clockworks~tiktok-followers-scraper",
      input: (h, limit) => ({ profiles: [h], maxFollowersPerProfile: 0, maxFollowingPerProfile: limit }),
      row: (r) => {
        if (r.connectionType && !/following/i.test(String(r.connectionType))) return null
        const m = (r.authorMeta ?? r) as Row
        const h = str(m.name) ?? str(m.uniqueId)
        return h ? { handle: norm(h), platform_user_id: String(m.id ?? ""), name: str(m.nickName) } : null
      },
    },
    // ~$0.14 / 1,000 on the free plan; minimum 30 rows per run.
    x: {
      id: "kaitoeasyapi~premium-x-follower-scraper-following-data",
      input: (h, limit) => ({ user_names: [h], getFollowing: true, getFollowers: false, maxFollowings: Math.max(30, limit) }),
      row: (r) => { const h = str(r.screen_name); return h ? { handle: norm(h), platform_user_id: String(r.id_str ?? r.id ?? ""), name: str(r.name) } : null },
    },
  } satisfies Partial<Record<Platform, FollowingActor>>,
  profile: {
    // Official actor, ~$2.60 / 1,000 profiles.
    instagram: { id: "apify~instagram-profile-scraper", input: (hs: string[]) => ({ usernames: hs }) },
  },
} as const

export class ApifyError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export async function runActor(actor: string, input: Row, o: ApifyOptions = {}): Promise<Row[]> {
  const token = o.token ?? paidKey("APIFY_TOKEN")
  if (!token) throw new ApifyError(401, "APIFY_TOKEN is not set. Sign up free at apify.com (no card) and put the token in .env.")
  const f = (o.fetch ?? (globalThis.fetch as unknown as NonNullable<ApifyOptions["fetch"]>))
  const q = new URLSearchParams({ timeout: String(o.timeoutSecs ?? 280), maxTotalChargeUsd: String(o.maxChargeUsd ?? 0.5), format: "json", clean: "true" })
  const url = `https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?${q}`
  const res = await f(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(input) })
  if (res.status === 408) throw new ApifyError(408, `${actor} ran past ${o.timeoutSecs ?? 280}s; use the async run endpoint for big lists`)
  if (!res.ok) throw new ApifyError(res.status, `${actor} failed with ${res.status}`)
  const rows = await res.json()
  return Array.isArray(rows) ? (rows as Row[]) : []
}

/**
 * Who `target` follows. `complete` is true only if fewer rows came back than asked for, i.e.
 * the actor reached the end of the list; otherwise a missing row proves nothing.
 */
export async function followingOf(platform: keyof typeof ACTORS.following, target: string, limit = 1000, o: ApifyOptions = {}): Promise<FollowingList> {
  const a: FollowingActor = ACTORS.following[platform]
  const rows = await runActor(a.id, a.input(norm(target), limit), o)
  const seen = new Map<string, FollowingList["following"][number]>()
  for (const r of rows) { const x = a.row(r); if (x && !seen.has(x.handle)) seen.set(x.handle, x) }
  const asked = (a.input(norm(target), limit).resultsLimit ?? a.input(norm(target), limit).maxFollowings ?? limit) as number
  return { platform, follower: norm(target), following: [...seen.values()], complete: rows.length < asked }
}

/** Who follows an X account (same actor as following, in followers mode; ~$0.14 / 1,000). */
export async function xFollowersOf(target: string, limit = 1000, o: ApifyOptions = {}): Promise<FollowingList> {
  const a = ACTORS.following.x
  const rows = await runActor(a.id, { user_names: [norm(target)], getFollowing: false, getFollowers: true, maxFollowers: Math.max(30, limit) }, o)
  const seen = new Map<string, FollowingList["following"][number]>()
  for (const r of rows) { const x = a.row(r); if (x && x.handle !== norm(target) && !seen.has(x.handle)) seen.set(x.handle, x) }
  return { platform: "x", follower: norm(target), following: [...seen.values()], complete: rows.length < Math.max(30, limit) }
}

/** Public Instagram profiles: bio and follower counts for search_people's filters. */
export async function instagramProfiles(handles: string[], o: ApifyOptions = {}): Promise<Profile[]> {
  const rows = await runActor(ACTORS.profile.instagram.id, ACTORS.profile.instagram.input(handles.map(norm)), o)
  return rows.flatMap((r) => {
    const h = str(r.username)
    if (!h) return []
    return [{
      platform: "instagram" as const, handle: norm(h), platform_user_id: String(r.id ?? ""),
      name: str(r.fullName), bio: str(r.biography), followers: num(r.followersCount), following: num(r.followsCount),
      url: `https://instagram.com/${norm(h)}`,
    }]
  })
}

/** Rough cost before running, from the list prices in ACTORS' comments (USD per 1,000 rows). */
export function estimateUsd(platform: keyof typeof ACTORS.following, targets: number, perTarget = 1000): number {
  const per1k = { instagram: 0.5, tiktok: 1.0, x: 0.14 }[platform]
  return Math.round(targets * perTarget * per1k / 10) / 100
}
