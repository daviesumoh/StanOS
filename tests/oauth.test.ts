// "Continue with Google / GitHub / X".
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"

const dir = mkdtempSync(path.join(tmpdir(), "stanos-oauth-"))
process.env.STANOS_DATA_DIR = dir
Object.assign(process.env, { GOOGLE_OAUTH_CLIENT_ID: "gid", GOOGLE_OAUTH_CLIENT_SECRET: "gs", GITHUB_CLIENT_ID: "hid", GITHUB_CLIENT_SECRET: "hs", X_CLIENT_ID: "xid", X_CLIENT_SECRET: "xs", X_SIGNIN: "on" })

describe("social sign-in", () => {
  it("links by provider id, then by verified email; X makes its own account", async () => {
    const { createAccount, oauthAccount } = await import("@/lib/auth/store")
    await createAccount({ name: "Ada", email: "ada@example.com", password: "correct-horse-1", phone: "+12055550100" }, dir)
    // Ada's password account never proved its email: Google doesn't sign into it.
    const { EmailTakenError } = await import("@/lib/auth/store")
    await assert.rejects(() => oauthAccount({ provider: "google", subject: "g-0", email: "ada@example.com", name: "Ada L", handle: null }, dir), EmailTakenError)
    const g = await oauthAccount({ provider: "google", subject: "g-1", email: "grace@example.com", name: "Grace", handle: null }, dir)
    assert.equal(g.created, true)
    const again = await oauthAccount({ provider: "google", subject: "g-1", email: null, name: null, handle: null }, dir)
    assert.equal(again.user.id, g.user.id, "linked by provider id")
    const x = await oauthAccount({ provider: "x", subject: "123", email: null, name: "Xavier", handle: "xav" }, dir)
    assert.equal(x.created, true)
    assert.equal(x.user.email, "x-123@signin.stanos")
    assert.equal(x.user.profile.socials.x, "xav")
    assert.equal((await oauthAccount({ provider: "x", subject: "123", email: null, name: null, handle: null }, dir)).user.id, x.user.id)
  })

  it("sign-in links carry state and PKCE; only configured providers show", async () => {
    const { startOAuth, enabledProviders } = await import("@/lib/auth/oauth")
    const s = startOAuth("x", "https://stanos.example")
    const u = new URL(s.url)
    assert.equal(u.searchParams.get("redirect_uri"), "https://stanos.example/api/auth/oauth/x/callback")
    assert.equal(u.searchParams.get("code_challenge_method"), "S256")
    assert.equal(u.searchParams.get("state"), s.state)
    assert.deepEqual(enabledProviders().map((p) => p.id), ["google", "github", "x"])
  })

  it("GitHub: the primary verified email; X: no email", async () => {
    const { finishOAuth } = await import("@/lib/auth/oauth")
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
    const gh = (async (url: string) => String(url).includes("access_token") ? json({ access_token: "t" })
      : String(url).endsWith("/user") ? json({ id: 9, login: "octo", name: "Octo Cat" })
      : json([{ email: "old@x.com", primary: false, verified: true }, { email: "Octo@X.com", primary: true, verified: true }])) as unknown as typeof fetch
    assert.deepEqual(await finishOAuth("github", "c", "v", "https://s", gh), { provider: "github", subject: "9", email: "octo@x.com", name: "Octo Cat", handle: null })
    const xf = (async (url: string) => String(url).includes("oauth2/token") ? json({ access_token: "t" }) : json({ data: { id: "55", username: "xav", name: "X" } })) as unknown as typeof fetch
    assert.equal((await finishOAuth("x", "c", "v", "https://s", xf)).email, null)
  })
})

describe("social sign-in, review fixes", () => {
  it("never signs into a password account by email; placeholder emails can't be claimed", async () => {
    const { createAccount, oauthAccount, EmailTakenError } = await import("@/lib/auth/store")
    const { signupSchema } = await import("@/lib/auth/validate")
    await createAccount({ name: "Attacker", email: "victim@gmail.com", password: "attacker-pass-1", phone: "+12055550199" }, dir)
    await assert.rejects(() => oauthAccount({ provider: "google", subject: "g-victim", email: "victim@gmail.com", name: "V", handle: null }, dir), EmailTakenError)
    assert.equal(signupSchema.safeParse({ name: "A", email: "x-55@signin.stanos", password: "longenough1", phone: "+12055550101" }).success, false)
    // A provider-verified account does link by email.
    const g = await oauthAccount({ provider: "google", subject: "g-2", email: "real@gmail.com", name: "R", handle: null }, dir)
    const gh = await oauthAccount({ provider: "github", subject: "77", email: "real@gmail.com", name: "R", handle: null }, dir)
    assert.equal(gh.user.id, g.user.id)
  })
})

describe("X sign-in switch", () => {
  it("hidden until X_SIGNIN=on, since the keys exist for @stanos__ before the callback is registered", async () => {
    const { enabledProviders } = await import("@/lib/auth/oauth")
    process.env.X_SIGNIN = ""
    assert.deepEqual(enabledProviders().map((p) => p.id), ["google", "github"])
    process.env.X_SIGNIN = "on"
    assert.deepEqual(enabledProviders().map((p) => p.id), ["google", "github", "x"])
  })
})

describe("linking while signed in", () => {
  it("a provider moves off an unfinished placeholder to the signed-in account; a real account keeps its own", async () => {
    const { createAccount, oauthAccount, linkIdentity, IdentityTakenError } = await import("@/lib/auth/store")
    const real = await createAccount({ name: "Luke", email: "luke-link@example.com", password: "long-enough-1", phone: "+12055550177" }, dir)
    // An earlier "Continue with X" made a placeholder account that never finished onboarding.
    const placeholder = await oauthAccount({ provider: "x", subject: "777", email: null, name: "Luke", handle: "lukeblomm" }, dir)
    assert.equal(placeholder.created, true)
    const linked = await linkIdentity(real.id, "x", "777", dir)
    assert.equal(linked.id, real.id)
    // Signing in with X now lands in the real account.
    assert.equal((await oauthAccount({ provider: "x", subject: "777", email: null, name: null, handle: null }, dir)).user.id, real.id)
    // Someone else's onboarded account keeps its link.
    const other = await createAccount({ name: "Other", email: "other-link@example.com", password: "long-enough-2", phone: "+12055550178" }, dir)
    await assert.rejects(() => linkIdentity(other.id, "x", "777", dir), IdentityTakenError)
  })
})
