// "Continue with Google / GitHub / X" for the web app. Each is on once its keys are set:
//   Google: GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET (scopes: openid email profile)
//   GitHub: GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET (scope: read:user user:email)
//   X:      X_CLIENT_ID, X_CLIENT_SECRET (the @stanos__ app; scope: users.read tweet.read)
// Callback: <public origin>/api/auth/oauth/<provider>/callback, registered with each provider.
// Google and GitHub give a verified email, which logs into (or creates) that account; X gives
// none, so its account is found by X user id and onboarding asks for an email.

import { createHash, randomBytes } from "node:crypto"

export type OAuthProvider = "google" | "github" | "x"
export type OAuthIdentity = { provider: OAuthProvider; subject: string; email: string | null; name: string | null; handle: string | null }

const CFG = {
  google: { label: "Google", id: "GOOGLE_OAUTH_CLIENT_ID", secret: "GOOGLE_OAUTH_CLIENT_SECRET", authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", scope: "openid email profile", pkce: true },
  github: { label: "GitHub", id: "GITHUB_CLIENT_ID", secret: "GITHUB_CLIENT_SECRET", authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", scope: "read:user user:email", pkce: false },
  x: { label: "X", id: "X_CLIENT_ID", secret: "X_CLIENT_SECRET", authorize: "https://x.com/i/oauth2/authorize", token: "https://api.x.com/2/oauth2/token", scope: "users.read tweet.read", pkce: true },
} as const

export const isProvider = (p: string): p is OAuthProvider => p in CFG
// X's keys are already set for @stanos__, so sign-in with X also needs X_SIGNIN=on: turn it on
// once the X portal lists <origin>/api/auth/oauth/x/callback, or X refuses every sign-in.
export const providerOn = (p: OAuthProvider) => Boolean(process.env[CFG[p].id]?.trim() && process.env[CFG[p].secret]?.trim() && (p !== "x" || process.env.X_SIGNIN?.trim() === "on"))
export const enabledProviders = () => (Object.keys(CFG) as OAuthProvider[]).filter(providerOn).map((p) => ({ id: p, label: CFG[p].label }))
const callbackUrl = (p: OAuthProvider, origin: string) => `${origin}/api/auth/oauth/${p}/callback`
const b64url = (b: Buffer) => b.toString("base64url")

/** Where to send the browser, and what the callback must check (kept in an httpOnly cookie). */
export function startOAuth(p: OAuthProvider, origin: string) {
  const c = CFG[p]
  const state = b64url(randomBytes(24))
  const verifier = b64url(randomBytes(32))
  const u = new URL(c.authorize)
  u.searchParams.set("client_id", process.env[c.id]!.trim())
  u.searchParams.set("redirect_uri", callbackUrl(p, origin))
  u.searchParams.set("response_type", "code")
  u.searchParams.set("scope", c.scope)
  u.searchParams.set("state", state)
  if (c.pkce) {
    u.searchParams.set("code_challenge", b64url(createHash("sha256").update(verifier).digest()))
    u.searchParams.set("code_challenge_method", "S256")
  }
  if (p === "google") u.searchParams.set("prompt", "select_account")
  return { url: u.toString(), state, verifier }
}

type Fetch = typeof fetch

/** Code → token → who they are. Throws on anything unexpected. */
export async function finishOAuth(p: OAuthProvider, code: string, verifier: string, origin: string, f: Fetch = fetch): Promise<OAuthIdentity> {
  const c = CFG[p]
  const id = process.env[c.id]!.trim(), secret = process.env[c.secret]!.trim()
  const form = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(p, origin) })
  if (c.pkce) form.set("code_verifier", verifier)
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }
  if (p === "x") headers.Authorization = `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`
  else { form.set("client_id", id); form.set("client_secret", secret) }
  const tr = await f(c.token, { method: "POST", headers, body: form, signal: AbortSignal.timeout(15_000) })
  const tok = await tr.json() as { access_token?: string; error?: string }
  if (!tr.ok || !tok.access_token) throw new Error(`token: ${tok.error ?? tr.status}`)
  const auth = { Authorization: `Bearer ${tok.access_token}`, Accept: "application/json", "User-Agent": "StanOS" }
  if (p === "google") {
    const u = await (await f("https://openidconnect.googleapis.com/v1/userinfo", { headers: auth })).json() as { sub?: string; email?: string; email_verified?: boolean; name?: string }
    if (!u.sub) throw new Error("google: no subject")
    return { provider: p, subject: u.sub, email: u.email_verified ? u.email?.toLowerCase() ?? null : null, name: u.name ?? null, handle: null }
  }
  if (p === "github") {
    const u = await (await f("https://api.github.com/user", { headers: auth })).json() as { id?: number; login?: string; name?: string }
    const emails = await (await f("https://api.github.com/user/emails", { headers: auth })).json() as { email: string; primary: boolean; verified: boolean }[]
    if (!u.id) throw new Error("github: no id")
    const email = Array.isArray(emails) ? (emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified))?.email ?? null : null
    return { provider: p, subject: String(u.id), email: email?.toLowerCase() ?? null, name: u.name ?? u.login ?? null, handle: null }
  }
  const u = await (await f("https://api.x.com/2/users/me", { headers: auth })).json() as { data?: { id?: string; username?: string; name?: string } }
  if (!u.data?.id) throw new Error("x: no id")
  return { provider: p, subject: u.data.id, email: null, name: u.data.name ?? null, handle: u.data.username ?? null }
}
