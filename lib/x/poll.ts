// Inbound X DMs: every X_POLL_MS (20 s), read @StanOS's recent DM events and hand new ones to the
// gateway, exactly like a Linq webhook. The newest handled event id is saved, so a restart
// doesn't answer old messages. Group DMs are skipped: StanOS takes asks in 1:1 DMs.

import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore, Store } from "@/lib/db/memory"
import { handleInbound } from "@/lib/gateway/handle-inbound"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"
import { XRateLimited, xAccount, xApi, xConnected, xUser } from "./client"

/** What /api/health shows about X polling (no secrets). */
// On globalThis: Next bundles instrumentation.ts and the API routes separately, so a module-level
// object would be a different copy in /api/health than in the poller.
type Stats = { started: boolean; polls: number; lastPollAt: string | null; lastOkAt: string | null; lastError: string | null; handled: number; lastHandledAt: string | null; newest: { id: string; at: string | null; mine: boolean; group: boolean } | null; lastSeen: string | null }
const gs = globalThis as unknown as { __stanosXStats?: Stats }
export const xPollStats: Stats = (gs.__stanosXStats ??= { started: false, polls: 0, lastPollAt: null, lastOkAt: null, lastError: null, handled: 0, lastHandledAt: null, newest: null, lastSeen: null })

type DmEvent = { id: string; event_type: string; text?: string; sender_id?: string; dm_conversation_id?: string; created_at?: string }

const FIELDS = "dm_event.fields=id,text,sender_id,dm_conversation_id,created_at,event_type"

/**
 * One pass. X bills $0.01 per DM event *returned*, so a quiet check asks for just the newest
 * event, and only reads more (up to 10) when it's new. Returns how many messages were handled.
 */
export async function pollOnce(store: LiveStore, f: typeof fetch = fetch): Promise<number> {
  if (!xConnected()) return 0
  const me = xAccount()!
  const last = cacheGet<string>("x-poll", "last") ?? null
  const head = await xApi<{ data?: DmEvent[] }>(`/dm_events?event_types=MessageCreate&max_results=1&${FIELDS}`, {}, f)
  const newest = head.data?.[0]
  // For /api/health: the newest DM X returns (no text), to tell "nothing new" from "not visible".
  xPollStats.newest = newest ? { id: newest.id, at: newest.created_at ?? null, mine: newest.sender_id === me.id, group: !/^\d+-\d+$/.test(newest.dm_conversation_id ?? "") } : null
  xPollStats.lastSeen = last
  // First run: start from now, don't answer the inbox's history.
  if (!last) { cacheSet("x-poll", "last", newest?.id ?? "0", null); return 0 }
  if (!newest || BigInt(newest.id) <= BigInt(last)) return 0
  const batch = await xApi<{ data?: DmEvent[] }>(`/dm_events?event_types=MessageCreate&max_results=10&${FIELDS}`, {}, f)
  const events = (batch.data ?? []).filter((e) => e.event_type === "MessageCreate" && e.sender_id && e.sender_id !== me.id && e.text)
  const fresh = events.filter((e) => BigInt(e.id) > BigInt(last)).sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
  cacheSet("x-poll", "last", newest.id, null) // StanOS's own newest message counts as seen too
  let n = 0
  for (const e of fresh) {
    const convo = e.dm_conversation_id ?? ""
    if (!/^\d+-\d+$/.test(convo)) continue // 1:1 conversations are "<id>-<id>"; groups aren't
    const from = `x:${e.sender_id}`
    const known = await store.findUserByPhone(from)
    await handleInbound({
      store, deliveryId: `x:${e.id}`, send: sendLinqMessage, group: createLinqGroup, now: new Date(),
      message: { eventId: `x:${e.id}`, messageId: `x:${e.id}`, chatId: `x:${convo}`, isGroup: false, from, text: e.text!, sentAt: e.created_at ?? new Date().toISOString() },
    }).catch((err) => { xPollStats.lastError = `handle ${e.id}: ${(err as Error).message}`.slice(0, 200); console.warn(`[x] couldn't handle ${e.id}: ${(err as Error).message}`) })
    // A new X user gets their display name and @username, so drafts and handles are right.
    if (!known) {
      const u = await xUser(e.sender_id!, f)
      const user = await store.findUserByPhone(from)
      if (u && user) {
        if (!user.name) await store.renameUser(user.id, u.name.split(/\s+/)[0])
        if (!(await store.listHandles(user.person_id)).some((h) => h.platform === "x")) await store.setHandles(user.person_id, [...(await store.listHandles(user.person_id)), { platform: "x", handle: u.username.toLowerCase() }])
      }
    }
    n++
  }
  return n
}

// GET /2/dm_events allows 15 requests per 15 minutes per user, so checks are at least
// X_POLL_MS (70 s) apart, and a 429 waits for X's reset time. For instant replies, use webhooks.
const g = globalThis as unknown as { __stanosXPoll?: ReturnType<typeof setTimeout> | true }
export function startXPolling(store: LiveStore): void {
  if (g.__stanosXPoll) return
  g.__stanosXPoll = true
  xPollStats.started = true
  console.log("[x] checking @StanOS DMs")
  const tick = async () => {
    let wait = Math.max(65_000, Number(process.env.X_POLL_MS ?? 70_000))
    xPollStats.polls++
    xPollStats.lastPollAt = new Date().toISOString()
    try {
      const n = await pollOnce(store)
      xPollStats.lastOkAt = new Date().toISOString()
      xPollStats.lastError = null
      if (n) { xPollStats.handled += n; xPollStats.lastHandledAt = xPollStats.lastOkAt; console.log(`[x] handled ${n} DM(s)`) }
    } catch (e) {
      xPollStats.lastError = (e as Error).message.slice(0, 200)
      if (e instanceof XRateLimited) wait = Math.max(wait, e.until - Date.now() + 2_000)
      else console.warn(`[x] poll failed: ${(e as Error).message}`)
    }
    const t = setTimeout(tick, wait)
    t.unref?.()
    g.__stanosXPoll = t
  }
  void tick()
}
