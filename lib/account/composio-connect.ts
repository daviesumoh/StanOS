// Connecting Gmail, Google Calendar and Outlook from the web app, through Composio. Several of
// each are fine (work and personal Gmail): every connection is its own account row
// ("gmail:<id>") and its own sync. The hosted sign-in is bound to the signed-in user and a
// browser nonce, like the X connect (lib/account/x-connect.ts).

import { randomBytes } from "node:crypto"
import { cacheGet, cacheSet } from "@/lib/cache"
import type { LiveStore } from "@/lib/db/memory"
import { POLL_MS } from "@/lib/sync/flow"
import { accountStatus, connectLink, type ComposioOptions } from "@/lib/sync/composio"

export const WEB_TOOLKITS = {
  gmail: { label: "Gmail", provider: "gmail" },
  googlecalendar: { label: "Google Calendar", provider: "google_calendar" },
  outlook: { label: "Outlook", provider: "outlook" },
} as const
export type WebToolkit = keyof typeof WEB_TOOLKITS
export const isWebToolkit = (t: string): t is WebToolkit => t in WEB_TOOLKITS
export const COMPOSIO_CONNECT_COOKIE = "stanos_composio_connect"
const TTL = 15 * 60
type Attempt = { userId: string; toolkit: WebToolkit; accountId: string }

export async function startComposioConnect(userId: string, toolkit: WebToolkit, origin: string, o: ComposioOptions = {}) {
  const state = randomBytes(24).toString("base64url")
  const back = new URL("/api/accounts/composio/complete", origin)
  back.searchParams.set("state", state)
  back.searchParams.set("toolkit", toolkit)
  const link = await connectLink(userId, toolkit, o, back.toString())
  cacheSet("composio-connect", state, { userId, toolkit, accountId: link.accountId } satisfies Attempt, TTL * 1000)
  return { state, url: link.url, ttl: TTL }
}

/** Composio sent the browser back: check it's the same browser and the account is live, then sync. */
export async function completeComposioConnect(store: LiveStore, state: string, browserState: string | undefined, now: Date, o: ComposioOptions = {}): Promise<WebToolkit | null> {
  if (!state || state !== browserState) return null
  const a = cacheGet<Attempt>("composio-connect", state)
  if (!a || !(await store.findUserById(a.userId))) return null
  cacheSet("composio-connect", state, null, 1) // claimed: a second callback can't also finish it
  if ((await accountStatus(a.accountId, o).catch(() => "UNKNOWN")) !== "ACTIVE") return null
  // Connecting again lifts an earlier "disconnect google" / "disconnect outlook".
  cacheSet("sync-off", `${a.userId}:${a.toolkit === "outlook" ? "outlook" : "google"}`, null, 1)
  await store.upsertAccount({ userId: a.userId, provider: `${WEB_TOOLKITS[a.toolkit].provider}:${a.accountId}`, externalId: a.accountId })
  const runAt = new Date(now.getTime() + POLL_MS).toISOString()
  // The same jobs as connecting by text: they sync, text the user what they found, and re-sync.
  if (a.toolkit === "outlook") await store.enqueueJob({ kind: "scrape", userId: a.userId, runAt, payload: { outlook: { account: a.accountId } } })
  else await store.enqueueJob({ kind: "scrape", userId: a.userId, runAt, payload: { google: a.toolkit === "gmail" ? { gmail: a.accountId } : { calendar: a.accountId } } })
  return a.toolkit
}

/** How many of each the user has connected. */
export function connectedCounts(accounts: { provider: string; status: string }[]): Record<WebToolkit, number> {
  const n = (p: string) => new Set(accounts.filter((x) => x.status === "active" && (x.provider === p || x.provider.startsWith(`${p}:`))).map((x) => (x as { external_id?: string }).external_id ?? x.provider)).size
  return { gmail: n("gmail"), googlecalendar: n("google_calendar"), outlook: n("outlook") }
}
