import assert from "node:assert/strict"
import { AsyncLocalStorage } from "node:async_hooks"
import { afterEach, beforeEach, describe, it } from "node:test"
import { publicAppUrl, publicOrigin } from "@/lib/public-url"
import { appUrl } from "@/lib/app-url"
import { startXConnect, completeXConnect, X_CONNECT_COOKIE } from "@/lib/account/x-connect"
import { getStore } from "@/lib/db/memory"
import { clearCache } from "@/lib/cache"
import type { ComposioOptions } from "@/lib/sync/composio"
process.env.STANOS_PAID_INGEST = "on" // these tests cover the paid connectors themselves
process.env.X_ENABLED = "on" // these tests cover the X features themselves

const internal = "http://localhost:8080/api/accounts/x/connect"
const origin = "https://stanos.example"
const savedEnv = { ...process.env }
// Next normally installs this global when it boots its server.
Object.assign(globalThis, { AsyncLocalStorage })
beforeEach(() => {
  Object.assign(process.env, { NODE_ENV: "production" })
  process.env.STANOS_PUBLIC_URL = origin
})
afterEach(() => {
  for (const key of ["NODE_ENV", "STANOS_PUBLIC_URL", "COMPOSIO_API_KEY"]) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  clearCache("x-connect-attempt")
})

describe("public app URLs behind Railway", () => {
  it("uses the configured HTTPS origin even when Next receives localhost:8080", () => {
    process.env.STANOS_PUBLIC_URL = `${origin}/`
    assert.equal(publicOrigin(internal), origin)
    assert.equal(publicAppUrl("/connect?saved=x", internal).href, `${origin}/connect?saved=x`)
    const spoofed = new Request(internal, { headers: { "x-forwarded-host": "other.example", "x-forwarded-proto": "http" } })
    assert.equal(appUrl("/login", spoofed).href, `${origin}/login`)
    assert.throws(() => publicAppUrl("//other.example/connect", internal))
  })

  it("rejects missing and invalid production settings", () => {
    delete process.env.STANOS_PUBLIC_URL
    assert.throws(() => publicOrigin(internal), /required in production/)
    assert.throws(() => appUrl("/login", new Request(internal)), /required in production/)
    for (const value of ["http://stanos.example", "https://localhost:8080", "https://127.0.0.1", "https://[::1]", "https://0.0.0.0", "https://app.railway.internal", `${origin}/connect`, `${origin}?x=1`, "https://user:password@stanos.example", "not a URL"]) {
      process.env.STANOS_PUBLIC_URL = value
      assert.throws(() => publicOrigin(internal), value)
    }
  })

  it("supports local development without deployment configuration", () => {
    Object.assign(process.env, { NODE_ENV: "development" })
    delete process.env.STANOS_PUBLIC_URL
    assert.equal(publicAppUrl("/connect", "http://localhost:3000/test").href, "http://localhost:3000/connect")
  })

  it("redirects alternate domains before login and keeps middleware redirects public", async () => {
    const { NextRequest } = await import("next/server")
    const { middleware } = await import("@/middleware")
    const alias = await middleware(new NextRequest("http://localhost:8080/connect?source=x", { headers: { host: "alias.example" } }))
    assert.equal(alias.headers.get("location"), `${origin}/connect?source=x`)
    const login = await middleware(new NextRequest("http://localhost:8080/connect", { headers: { host: "stanos.example" } }))
    assert.equal(login.headers.get("location"), `${origin}/login?next=%2Fconnect`)
  })

  it("keeps expired-token and account form redirects off the internal origin", async () => {
    const { POST: connect } = await import("@/app/api/accounts/x/connect/route")
    const { POST: accounts } = await import("@/app/api/accounts/route")
    const { POST: disconnect } = await import("@/app/api/accounts/disconnect/route")
    for (const [handler, body] of [[connect, "token=invalid"], [accounts, "provider=x"], [disconnect, "provider=invalid"]] as const) {
      const response = await handler(new Request(internal, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "text/html" }, body }))
      assert.equal(response.status, 303)
      assert.equal(new URL(response.headers.get("location")!).origin, origin)
    }
  })
})

describe("X callback with an internal request origin", () => {
  it("uses the public callback and preserves verification, success, failure, and replay handling", async () => {
    // Supply Next's request context so the real route reads/writes its cookie jar.
    const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external")
    const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external")
    const { ResponseCookies } = await import("next/dist/compiled/@edge-runtime/cookies")
    const { GET } = await import("@/app/api/accounts/x/complete/route")
    const store = getStore()
    const { user } = await store.createUser({ phone: "+14165550987" })
    let callback = ""
    let status = "INITIATED"
    const options: ComposioOptions = { apiKey: "test", fetch: async (url, init) => {
      const body = JSON.parse(init?.body || "{}")
      if (body.callback_url) callback = body.callback_url
      const value = url.endsWith("/tool_router/session") ? { session_id: "session" }
        : url.endsWith("/link") ? { redirect_url: "https://connect.composio.dev/link/test", connected_account_id: "ca_railway" }
        : { status }
      return { ok: true, status: 200, json: async () => value, text: async () => "" }
    } }
    const attempt = await startXConnect(user.id, internal, options)
    assert.equal(new URL(callback).origin, origin)
    assert.equal(new URL(callback).pathname, "/api/accounts/x/complete")
    assert.equal(new URL(callback).searchParams.get("state"), attempt.state)
    assert.equal(await completeXConnect(store, attempt.state, "wrong-browser", "ca_railway", options), false)
    assert.equal(await completeXConnect(store, attempt.state, attempt.state, "wrong-account", options), false)
    assert.equal(await completeXConnect(store, attempt.state, attempt.state, "ca_railway", options), false)
    assert.equal(await completeXConnect(store, "expired-state", "expired-state", "ca_railway", options), false)

    const cookieJar = new ResponseCookies(new Headers())
    cookieJar.set(X_CONNECT_COOKIE, attempt.state)
    // Only request cookies are used by cookies() in the action phase here.
    const context = { type: "request", phase: "action", userspaceMutableCookies: cookieJar } as unknown as Parameters<typeof workUnitAsyncStorage.run>[0]
    const workContext = { route: "/api/accounts/x/complete" } as Parameters<typeof workAsyncStorage.run>[0]
    const originalFetch = globalThis.fetch
    process.env.COMPOSIO_API_KEY = "test"
    globalThis.fetch = (async () => new Response(JSON.stringify({ status }), { headers: { "content-type": "application/json" } })) as typeof fetch
    const request = () => new Request(`http://localhost:8080/api/accounts/x/complete?state=${attempt.state}&connected_account_id=ca_railway`)
    const complete = () => workAsyncStorage.run(workContext, () => workUnitAsyncStorage.run(context, () => GET(request())))
    try {
      const pending = await complete()
      assert.equal(new URL(pending.headers.get("location")!).origin, origin)
      assert.ok(new URL(pending.headers.get("location")!).searchParams.has("error"))
      status = "ACTIVE"
      const success = await complete()
      assert.equal(success.headers.get("location"), `${origin}/connect?saved=x`)
      assert.equal(cookieJar.get(X_CONNECT_COOKIE)?.value, "")
      assert.equal((await store.listAccounts(user.id)).find((account) => account.provider === "x")?.external_id, "ca_railway")
      assert.equal(await completeXConnect(store, attempt.state, attempt.state, "ca_railway", options), false)
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
