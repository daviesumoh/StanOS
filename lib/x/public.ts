// Public X data through X API v2 with the app's bearer token (X_BEARER_TOKEN): profiles by
// username and an account's recent posts. Separate from client.ts, which acts as @StanOS with
// user tokens for DMs.
//
// Every call is a GET, so retrying is safe: a 429 waits for the window X names in
// x-rate-limit-reset; a 5xx, timeout or dropped connection backs off 1s, 2s, 4s (plus jitter).

import { profilesFromLookup, type XProfile } from "@/lib/ingest/x-posts"

const API = "https://api.x.com/2"
const USER_FIELDS = "description,public_metrics,protected,affiliation"
const RETRIES = 3
// X's windows are 15 minutes; a reset further out than this means a wrong clock or header.
const MAX_RATE_WAIT_MS = 16 * 60_000

export class XApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export interface XPublicOptions {
  token: string
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  random?: () => number
  timeoutMs?: number
}

export function xPublic(o: XPublicOptions) {
  const f = o.fetch ?? fetch
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = o.now ?? Date.now
  const random = o.random ?? Math.random

  async function get(path: string, params: Record<string, string>): Promise<unknown> {
    const url = `${API}${path}?${new URLSearchParams(params)}`
    for (let attempt = 0; ; attempt++) {
      let res: Response
      try {
        res = await f(url, { headers: { Authorization: `Bearer ${o.token}` }, signal: AbortSignal.timeout(o.timeoutMs ?? 15_000) })
      } catch (e) {
        if (attempt >= RETRIES) throw e
        await sleep(1000 * 2 ** attempt + random() * 250)
        continue
      }
      if (res.status === 429 && attempt < RETRIES) {
        const reset = Number(res.headers.get("x-rate-limit-reset"))
        const wait = reset ? reset * 1000 - now() + 1000 : 60_000
        await sleep(Math.min(Math.max(wait, 1000), MAX_RATE_WAIT_MS))
        continue
      }
      if (res.status >= 500 && attempt < RETRIES) {
        await sleep(1000 * 2 ** attempt + random() * 250)
        continue
      }
      const type = res.headers.get("content-type") ?? ""
      if (!type.includes("json")) throw new XApiError(res.status, `X ${res.status}: reply is not JSON (${type || "no content type"})`)
      const body = (await res.json()) as unknown
      if (!res.ok) {
        const problem = (typeof body === "object" && body ? body : {}) as { title?: unknown; detail?: unknown }
        const title = typeof problem.title === "string" ? problem.title : "request refused"
        const detail = typeof problem.detail === "string" ? ` (${problem.detail})` : ""
        throw new XApiError(res.status, `X ${res.status}: ${title}${detail}`)
      }
      return body
    }
  }

  return {
    /** Profiles for these usernames, 100 per call. missing: usernames X doesn't know or has suspended. */
    async lookup(usernames: string[]): Promise<{ profiles: XProfile[]; missing: string[] }> {
      for (const u of usernames) if (!/^\w{1,15}$/.test(u)) throw new Error(`invalid X username: ${JSON.stringify(u)}`)
      const out = { profiles: [] as XProfile[], missing: [] as string[] }
      for (let i = 0; i < usernames.length; i += 100) {
        const batch = profilesFromLookup(await get("/users/by", { usernames: usernames.slice(i, i + 100).join(","), "user.fields": USER_FIELDS }))
        out.profiles.push(...batch.profiles)
        out.missing.push(...batch.missing)
      }
      return out
    },

    /** Profiles for these X ids, 100 per call: unlike a username, an id survives a rename. missing: ids X doesn't return. */
    async lookupIds(ids: string[]): Promise<{ profiles: XProfile[]; missing: string[] }> {
      for (const id of ids) if (!/^\d{1,25}$/.test(id)) throw new Error(`invalid X user id: ${JSON.stringify(id)}`)
      const out = { profiles: [] as XProfile[], missing: [] as string[] }
      for (let i = 0; i < ids.length; i += 100) {
        const batch = profilesFromLookup(await get("/users", { ids: ids.slice(i, i + 100).join(","), "user.fields": USER_FIELDS }))
        out.profiles.push(...batch.profiles)
        out.missing.push(...batch.missing)
      }
      return out
    },

    /** The account's latest `count` posts (X serves 5 to 100 per call), raw, for engagementsFromTimeline. */
    async posts(userId: string, count = 20): Promise<unknown[]> {
      if (!/^\d+$/.test(userId)) throw new Error(`invalid X user id: ${JSON.stringify(userId)}`)
      if (!Number.isInteger(count) || count < 5 || count > 3200) throw new Error("posts must be a whole number from 5 to 3200")
      const out: unknown[] = []
      let token: string | undefined
      // X bills per post returned, so each call asks for only what is still wanted.
      for (let left = count; left > 0; left -= 100) {
        const page = await get(`/users/${userId}/tweets`, {
          max_results: String(Math.max(5, Math.min(100, left))),
          "tweet.fields": "created_at,in_reply_to_user_id,referenced_tweets,entities,author_id",
          expansions: "referenced_tweets.id.author_id,in_reply_to_user_id,entities.mentions.username",
          "user.fields": "username",
          ...(token ? { pagination_token: token } : {}),
        })
        out.push(page)
        const meta = typeof page === "object" && page && "meta" in page ? (page as { meta?: { next_token?: unknown } }).meta : undefined
        token = typeof meta?.next_token === "string" ? meta.next_token : undefined
        if (!token) break
      }
      return out
    },
  }
}
