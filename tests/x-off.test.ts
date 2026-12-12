import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { connectionRows } from "@/lib/account/connections"
import { enabledProviders } from "@/lib/auth/oauth"
import { emptyProfile } from "@/lib/auth/types"
import { createMemoryStore } from "@/lib/db/memory"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"
import { ensureXNetworkSync } from "@/lib/sync/x-network"

describe("X is off unless X_ENABLED=on (it runs on the paid X developer account)", () => {
  it("with keys set: no sign-in with X, no X row, no follow import, no X DMs", async () => {
    Object.assign(process.env, { X_CLIENT_ID: "xid", X_CLIENT_SECRET: "xs", X_SIGNIN: "on", X_ENABLED: "" })
    const realFetch = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => { calls++; throw new Error("no network in this test") }) as typeof fetch
    try {
      assert.ok(!enabledProviders().some((p) => p.id === "x"))
      const user = { id: "u", email: "off@example.com", profile: { ...emptyProfile("Off"), socials: { instagram: "", x: "off", linkedin: "", tiktok: "" } } }
      assert.ok(!connectionRows(user, []).some((r) => r.name === "X"))
      const store = createMemoryStore()
      const { user: u } = await store.createUser({ phone: "+15550001111" })
      await store.upsertAccount({ userId: u.id, provider: "x", externalId: "ca_x" })
      assert.equal(await ensureXNetworkSync(store, u.id), undefined)
      assert.equal((await store.listDueJobs(new Date(Date.now() + 60_000).toISOString())).length, 0)
      assert.match((await sendLinqMessage("x:123", "hi")).messageId, /^blocked-/)
      assert.match((await createLinqGroup(["x:1", "x:2"], "hi")).messageId, /^blocked-/)
      assert.match((await createLinqGroup(["+15550002222", "x:2"], "hi")).chatId, /^blocked-/)
      assert.equal(calls, 0)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
