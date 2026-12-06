import assert from "node:assert/strict"
import { afterEach, beforeEach, describe, it } from "node:test"
import { startXConnect } from "@/lib/account/x-connect"
import { clearCache } from "@/lib/cache"
import { connectLink, type ComposioOptions } from "@/lib/sync/composio"

const saved = { ...process.env }
beforeEach(() => {
  process.env.STANOS_PUBLIC_URL = "https://stanos.example"
  process.env.COMPOSIO_TWITTER_AUTH_CONFIG_ID = "ac_custom_x"
})
afterEach(() => {
  for (const key of ["STANOS_PUBLIC_URL", "COMPOSIO_TWITTER_AUTH_CONFIG_ID"]) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  }
  clearCache("x-connect-attempt")
})

describe("X custom OAuth configuration", () => {
  const options = (toolkit: string, expectedConfig?: string): ComposioOptions => ({ apiKey: "test", fetch: async (url, init) => {
    const body = JSON.parse(init?.body ?? "{}")
    if (url.endsWith("/tool_router/session")) {
      assert.equal(body.user_id, "owner")
      assert.deepEqual(body.toolkits, { enable: [toolkit] })
      assert.deepEqual(body.auth_configs, expectedConfig ? { [toolkit]: expectedConfig } : undefined)
      return { ok: true, status: 201, json: async () => ({ session_id: "session" }), text: async () => "" }
    }
    assert.ok(url.endsWith("/tool_router/session/session/link"))
    assert.equal(body.toolkit, toolkit)
    if (toolkit === "twitter") {
      assert.equal(new URL(body.callback_url).origin, "https://stanos.example")
      assert.equal(new URL(body.callback_url).pathname, "/api/accounts/x/complete")
      assert.ok(new URL(body.callback_url).searchParams.get("state"))
    }
    return { ok: true, status: 201, json: async () => ({ redirect_url: "https://connect.composio.dev/link/test", connected_account_id: "ca_expected" }), text: async () => "" }
  } })

  it("explicitly selects the project's X config when creating the session", async () => {
    const result = await startXConnect("owner", "http://localhost:8080", options("twitter", "ac_custom_x"))
    assert.equal(result.url, "https://connect.composio.dev/link/test")
  })

  it("allows an explicit config override for the same toolkit", async () => {
    await startXConnect("owner", "http://localhost:8080", { ...options("twitter", "ac_override"), authConfigId: "ac_override" })
  })

  it("keeps managed Google authentication independent of the X config", async () => {
    await connectLink("owner", "gmail", options("gmail"))
  })
})
