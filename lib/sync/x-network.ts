import { xOn } from "@/lib/x/enabled"
import { cacheGet, cacheSet, DAY } from "@/lib/cache"
import type { LiveStore, UserRow } from "@/lib/db/memory"
import { personId } from "@/lib/ingest/merge"
import { addConnection, addFollow, addPerson, connectionsOfUser, flushNetworkWrites, personByHandle, type NetHandle, type NetPerson } from "@/lib/tools/network-data"
import { ComposioError, proxyGet, type ComposioOptions } from "./composio"

type XUser = { id: string; username: string; name: string; description?: string; location?: string; public_metrics?: { followers_count?: number } }
type Page = { data?: XUser[]; meta?: { next_token?: string }; errors?: unknown[] }
export type XNetworkJob = { xNetwork: { account: string; phase?: "following" | "followers" | "peers"; self?: string; cursor?: string; peer?: number; unavailable?: number; peers?: Array<{ id: string; person: string }> } }
export type XNetworkStatus = { account: string; state: "queued" | "syncing" | "complete" | "partial" | "error"; message: string; updatedAt: string }
export const xNetworkStatus = (userId: string) => cacheGet<XNetworkStatus>("x-network", userId)
export const isXNetworkJob = (p: unknown): p is XNetworkJob => Boolean(p && typeof p === "object" && "xNetwork" in p)

function status(userId: string, account: string, state: XNetworkStatus["state"], message: string, now: Date) {
  cacheSet("x-network", userId, { account, state, message, updatedAt: now.toISOString() } satisfies XNetworkStatus, 30 * DAY)
}

/** Also repairs connections made before authorization started an import. */
export async function ensureXNetworkSync(store: LiveStore, userId: string, now = new Date()) {
  if (!xOn()) return undefined
  const account = (await store.listAccounts(userId)).find((a) => a.provider === "x" && a.status === "active")
  if (!account) return undefined
  const previous = xNetworkStatus(userId)
  if (previous?.account === account.external_id) return previous
  await store.enqueueJob({ kind: "scrape", userId, runAt: now.toISOString(), payload: { xNetwork: { account: account.external_id } } satisfies XNetworkJob })
  status(userId, account.external_id, "queued", "X is connected. Waiting to import your network.", now)
  return xNetworkStatus(userId)
}

function savePerson(account: XUser): string {
  const handle = account.username.toLowerCase()
  const id = personByHandle("x", handle)?.id ?? personId(`x:${handle}`)
  addPerson({ id, name: account.name || handle, bio: account.description ?? null, city: account.location ?? null, followers: account.public_metrics?.followers_count ?? null, org: null, role: null, refreshed_at: new Date().toISOString() } as unknown as NetPerson,
    [{ person_id: id, platform: "x", handle, url: `https://x.com/${handle}`, platform_user_id: account.id } as unknown as NetHandle])
  return id
}

/** One API page per durable job, so pagination and rate-limit retries survive restarts. */
export async function runXNetworkJob(store: LiveStore, user: UserRow, job: XNetworkJob, now: Date, options: ComposioOptions = {}) {
  const j = job.xNetwork
  const active = (await store.listAccounts(user.id)).some((a) => a.provider === "x" && a.status === "active" && a.external_id === j.account)
  if (!active) return // Disconnecting or reconnecting invalidates old queued work.
  const again = async (next: XNetworkJob["xNetwork"], delay = 1000) => {
    await flushNetworkWrites()
    await store.enqueueJob({ kind: "scrape", userId: user.id, runAt: new Date(now.getTime() + delay).toISOString(), payload: { xNetwork: next } satisfies XNetworkJob })
  }
  try {
    status(user.id, j.account, "syncing", j.phase === "peers" ? "Your people are imported. Checking connections between them…" : "Importing who you follow and who follows you on X…", now)
    if (!j.self) {
      const me = await proxyGet<{ data: XUser }>(user.id, j.account, "/2/users/me", {}, options)
      if (!me?.data?.id || !me.data.username) throw new Error("X did not return your profile")
      await again({ ...j, self: me.data.id, phase: "following" })
      return
    }
    const phase = j.phase ?? "following"
    const peer = phase === "peers" ? j.peers?.[j.peer ?? 0] : undefined
    if (phase === "peers" && !peer) {
      status(user.id, j.account, j.unavailable ? "partial" : "complete", j.unavailable ? `X people imported. ${j.unavailable} accounts could not be read; some connections are unavailable.` : "X network imported. Lines show saved follows and introduction routes.", now)
      return
    }
    const page = await proxyGet<Page>(user.id, j.account, `/2/users/${peer?.id ?? j.self}/${phase === "followers" ? "followers" : "following"}`, {
      max_results: 1000, pagination_token: j.cursor, "user.fields": "id,name,username,description,location,public_metrics",
    }, options)
    if (!page || page.errors?.length || (!Array.isArray(page.data) && !page.meta)) throw new Error("X returned an incomplete response")
    const peers = new Map((j.peers ?? []).map((p) => [p.id, p]))
    for (const account of page.data ?? []) {
      if (account.id === j.self) continue
      if (peer) {
        const known = personByHandle("x", account.username)
        if (known && known.id !== peer.person && connectionsOfUser(user.id).some((c) => c.person_id === known.id)) addFollow(peer.person, known.id, "x")
      } else {
        const id = savePerson(account)
        if (id === user.person_id) continue
        peers.set(account.id, { id: account.id, person: id })
        addConnection({ user_id: user.id, person_id: id, source: "x_scrape", i_follow: phase === "following", follows_me: phase === "followers" })
        addFollow(phase === "following" ? user.person_id : id, phase === "following" ? id : user.person_id, "x")
      }
    }
    const next = { ...j, peers: [...peers.values()] }
    if (page.meta?.next_token) {
      if (page.meta.next_token === j.cursor) throw new Error("X repeated a pagination cursor")
      await again({ ...next, cursor: page.meta.next_token })
    } else if (phase === "following") await again({ ...next, phase: "followers", cursor: undefined })
    else if (phase === "followers") {
      await again({ ...next, phase: "peers", peer: 0, cursor: undefined })
    } else await again({ ...j, peer: (j.peer ?? 0) + 1, cursor: undefined })
  } catch (error) {
    const code = error instanceof ComposioError ? error.status : 0
    if (j.phase === "peers" && (code === 403 || code === 404)) {
      await again({ ...j, peer: (j.peer ?? 0) + 1, cursor: undefined, unavailable: (j.unavailable ?? 0) + 1 })
      return
    }
    const blocked = [400, 401, 402, 403, 404].includes(code)
    const message = code === 402 ? "X API usage credits are required. Check X billing before retrying the connection." : blocked ? "X could not read this network. Check X API access and permissions, then reconnect X." : code === 429 ? "X rate limit reached. Import will resume automatically in 15 minutes." : "X import failed. Saved people are kept; retrying automatically."
    status(user.id, j.account, "error", message, now)
    if (!blocked) await again(j, code === 429 ? 15 * 60_000 : 60_000)
  }
}
