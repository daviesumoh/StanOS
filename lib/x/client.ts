// StanOS on X: the @StanOS account's DMs, through X API v2 (classic DMs, OAuth 2.0 user context).
//
// - Login: /api/x/login?key=X_LOGIN_KEY, as @StanOS, once. Tokens (with offline.access) are kept in
//   the cache on the data volume and refreshed when they expire.
// - Inbound: lib/x/poll.ts reads new DM events and hands them to the same gateway as iMessage,
//   with the sender as "x:<user id>".
// - Outbound: send() and group() here; lib/linq/send.ts routes any "x:" recipient to them.
//
// Needs X_CLIENT_ID and X_CLIENT_SECRET (developer portal → app → OAuth 2.0), the callback
// <STANOS_PUBLIC_URL>/api/x/callback registered there, and X_LOGIN_KEY to protect the login link.

import { createHash, randomBytes } from "node:crypto"
import { cacheGet, cacheSet } from "@/lib/cache"

const API = "https://api.x.com/2"
export const X_SCOPES = ["dm.read", "dm.write", "tweet.read", "users.read", "offline.access"]
type Tokens = { access_token: string; refresh_token?: string; expires_at: number; user_id: string; username: string }
type Fetch = typeof fetch

export const xConfigured = () => Boolean(process.env.X_CLIENT_ID && process.env.X_CLIENT_SECRET)
export const xConnected = () => Boolean(cacheGet<Tokens>("x-auth", "stanos"))
export const xAccount = () => { const t = cacheGet<Tokens>("x-auth", "stanos"); return t ? { id: t.user_id, username: t.username } : null }
const publicUrl = () => (process.env.STANOS_PUBLIC_URL || "https://stanos-production.up.railway.app").replace(/\/$/, "")
export const callbackUrl = () => `${publicUrl()}/api/x/callback`
const b64url = (b: Buffer) => b.toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")
const basic = () => `Basic ${Buffer.from(`${process.env.X_CLIENT_ID}:${process.env.X_CLIENT_SECRET}`).toString("base64")}`

/** Step 1: where @StanOS signs in. PKCE verifier kept for 10 minutes under the state. */
export function authorizeUrl(): string {
  const state = b64url(randomBytes(16))
  const verifier = b64url(randomBytes(32))
  cacheSet("x-oauth", state, verifier, 10 * 60_000)
  const q = new URLSearchParams({
    response_type: "code", client_id: process.env.X_CLIENT_ID ?? "", redirect_uri: callbackUrl(), scope: X_SCOPES.join(" "),
    state, code_challenge: b64url(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256",
  })
  return `https://x.com/i/oauth2/authorize?${q}`
}

async function tokenRequest(form: Record<string, string>, f: Fetch): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const res = await f(`${API}/oauth2/token`, { method: "POST", headers: { Authorization: basic(), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() })
  if (!res.ok) throw new Error(`X token ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

/** Step 2: the callback. Exchanges the code, learns which account signed in, saves tokens. */
export async function finishLogin(state: string, code: string, f: Fetch = fetch): Promise<{ username: string }> {
  const verifier = cacheGet<string>("x-oauth", state)
  if (!verifier) throw new Error("login expired; start again")
  cacheSet("x-oauth", state, null, 1)
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(), code_verifier: verifier, client_id: process.env.X_CLIENT_ID ?? "" }, f)
  const me = await (await f(`${API}/users/me`, { headers: { Authorization: `Bearer ${t.access_token}` } })).json() as { data: { id: string; username: string } }
  cacheSet("x-auth", "stanos", { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + t.expires_in * 1000, user_id: me.data.id, username: me.data.username } satisfies Tokens, null)
  return { username: me.data.username }
}

/** A valid access token for @StanOS, refreshed a minute before it expires. */
async function token(f: Fetch): Promise<Tokens> {
  const t = cacheGet<Tokens>("x-auth", "stanos")
  if (!t) throw new Error("@StanOS isn't connected to X")
  if (t.expires_at - Date.now() > 60_000 || !t.refresh_token) return t
  const r = await tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: process.env.X_CLIENT_ID ?? "" }, f)
  const next = { ...t, access_token: r.access_token, refresh_token: r.refresh_token ?? t.refresh_token, expires_at: Date.now() + r.expires_in * 1000 }
  cacheSet("x-auth", "stanos", next, null)
  return next
}

export async function xApi<T>(path: string, init: { method?: string; body?: unknown } = {}, f: Fetch = fetch): Promise<T> {
  const t = await token(f)
  const res = await f(`${API}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${t.access_token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  })
  if (res.status === 429) {
    // X's per-endpoint window: remember when it resets, so the poller waits instead of hammering.
    const reset = Number(res.headers.get("x-rate-limit-reset") ?? 0) * 1000
    throw new XRateLimited(reset > Date.now() ? reset : Date.now() + 60_000)
  }
  if (!res.ok) throw new Error(`X ${init.method ?? "GET"} ${path} → ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json() as Promise<T>
}

/** X refused for rate limits; `until` is when the window resets (ms since epoch). */
export class XRateLimited extends Error {
  until: number
  constructor(until: number) { super(`X rate limit until ${new Date(until).toISOString()}`); this.until = until }
}

const idOf = (handle: string) => handle.replace(/^x:/, "")

/** A DM to one person ("x:<user id>"). Same shape as a Linq send. */
export async function xSend(to: string, text: string, f: Fetch = fetch): Promise<{ messageId: string; chatId: string }> {
  const r = await xApi<{ data: { dm_conversation_id: string; dm_event_id: string } }>(`/dm_conversations/with/${idOf(to)}/messages`, { method: "POST", body: { text } }, f)
  return { messageId: `x:${r.data.dm_event_id}`, chatId: `x:${r.data.dm_conversation_id}` }
}

/** A group DM with these people (and @StanOS). */
export async function xGroup(to: string[], text: string, f: Fetch = fetch): Promise<{ messageId: string; chatId: string }> {
  const r = await xApi<{ data: { dm_conversation_id: string; dm_event_id: string } }>(`/dm_conversations`, { method: "POST", body: { conversation_type: "Group", participant_ids: to.map(idOf), message: { text } } }, f)
  return { messageId: `x:${r.data.dm_event_id}`, chatId: `x:${r.data.dm_conversation_id}` }
}

/** Display name and @username for an X user id. */
export async function xUser(id: string, f: Fetch = fetch): Promise<{ name: string; username: string } | null> {
  try { return (await xApi<{ data: { name: string; username: string } }>(`/users/${idOf(id)}`, {}, f)).data } catch { return null }
}
