// Composio over REST (v3.1): per-user Google sign-in, connection status, and a proxy that calls
// Google's APIs as that user. Auth-only use: our own code reads the data, Composio holds the
// tokens. No SDK; `fetch` is injectable for tests. Needs COMPOSIO_API_KEY (server only).
//   https://docs.composio.dev/docs/authentication/managed-auth-for-custom-tools
import { paidKey } from "@/lib/paid"

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>

export interface ComposioOptions { apiKey?: string; fetch?: Fetch; base?: string; authConfigId?: string }

export class ComposioError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export const composioOn = (o: ComposioOptions = {}) => Boolean(o.apiKey ?? paidKey("COMPOSIO_API_KEY"))

async function call<T>(path: string, body: unknown, o: ComposioOptions, method = "POST"): Promise<T> {
  const key = o.apiKey ?? paidKey("COMPOSIO_API_KEY")
  if (!key) throw new ComposioError(401, "COMPOSIO_API_KEY is not set")
  const f = o.fetch ?? (globalThis.fetch as unknown as Fetch)
  const res = await f(`${o.base ?? "https://backend.composio.dev"}/api/v3.1${path}`, {
    method,
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify(body),
  })
  if (!res.ok) throw new ComposioError(res.status, `composio ${path} → ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return (await res.json()) as T
}

/** Deletes a connected account at Composio (the user's tokens go with it). */
export async function deleteAccount(accountId: string, o: ComposioOptions = {}): Promise<void> {
  // Not gated by paidKey: disconnecting must still revoke the user's tokens with paid ingest off.
  const key = o.apiKey ?? process.env.COMPOSIO_API_KEY
  if (!key) return
  const f = o.fetch ?? (globalThis.fetch as unknown as Fetch)
  const res = await f(`${o.base ?? "https://backend.composio.dev"}/api/v3/connected_accounts/${encodeURIComponent(accountId)}`, { method: "DELETE", headers: { "x-api-key": key } })
  if (!res.ok && res.status !== 404) throw new ComposioError(res.status, `composio delete → ${res.status}`)
}

/** A Connect Link for one toolkit ("gmail", "googlecalendar"), owned by our user id. */
export async function connectLink(userId: string, toolkit: string, o: ComposioOptions = {}, callbackUrl?: string): Promise<{ url: string; accountId: string }> {
  const s = await call<{ session_id: string }>("/tool_router/session", {
    user_id: userId,
    toolkits: { enable: [toolkit] },
    ...(o.authConfigId ? { auth_configs: { [toolkit]: o.authConfigId } } : {}),
  }, o)
  const l = await call<{ redirect_url: string; connected_account_id: string }>(`/tool_router/session/${s.session_id}/link`, { toolkit, ...(callbackUrl ? { callback_url: callbackUrl } : {}) }, o)
  return { url: l.redirect_url, accountId: l.connected_account_id }
}

/** ACTIVE once the user has signed in; INITIATED or INACTIVE while waiting; FAILED, EXPIRED or REVOKED ends it. */
export async function accountStatus(accountId: string, o: ComposioOptions = {}): Promise<string> {
  const a = await call<{ status?: string }>(`/connected_accounts/${encodeURIComponent(accountId)}`, undefined, o, "GET")
  return a.status ?? "UNKNOWN"
}

/** GET a provider URL as the connected account. Returns the provider's JSON body. */
export async function proxyGet<T>(userId: string, accountId: string, endpoint: string, query: Record<string, string | number | undefined> = {}, o: ComposioOptions = {}): Promise<T> {
  const parameters = Object.entries(query).filter(([, v]) => v !== undefined).map(([name, value]) => ({ name, value: String(value), type: "query" })) // REST v3.1 uses `type` (the SDK says `in`)
  const r = await call<{ status?: number; data?: unknown }>("/tools/execute/proxy", { user_id: userId, connected_account_id: accountId, endpoint, method: "GET", parameters }, o)
  if (r.status && r.status >= 400) throw new ComposioError(r.status, `provider ${endpoint} → ${r.status}`)
  return r.data as T
}
