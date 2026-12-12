import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { connectionRows } from "@/lib/account/connections"
import { enabledProviders } from "@/lib/auth/oauth"
import { emptyProfile } from "@/lib/auth/types"
import { createMemoryStore } from "@/lib/db/memory"
import { createLinqGroup, sendLinqMessage } from "@/lib/linq/send"
import { ensureXNetworkSync } from "@/lib/sync/x-network"
import { composioOn, deleteAccount } from "@/lib/sync/composio"
import { offerConnections } from "@/lib/onboarding/optin"
import { runGoogleJob } from "@/lib/sync/flow"
import { apifyOn } from "@/lib/tools/scrape"

describe("X and paid ingest are off by default (they spend Luke's X account and the team's credits)", () => {
  it("with keys set: no sign-in with X, X/Gmail/Calendar/Outlook turned off, contacts still upload, no X DMs, no network", async () => {
    Object.assign(process.env, { X_CLIENT_ID: "xid", X_CLIENT_SECRET: "xs", X_SIGNIN: "on", X_ENABLED: "", COMPOSIO_API_KEY: "ck", APIFY_TOKEN: "at", SOCIALCRAWL_API_KEY: "sk", STANOS_PAID_INGEST: "" })
    const realFetch = globalThis.fetch
    let calls = 0
    globalThis.fetch = (async () => { calls++; throw new Error("no network in this test") }) as typeof fetch
    try {
      assert.ok(!enabledProviders().some((p) => p.id === "x"))
      const user = { id: "u", email: "off@example.com", profile: { ...emptyProfile("Off"), socials: { instagram: "", x: "off", linkedin: "", tiktok: "" } } }
      const rows = connectionRows(user, [])
      assert.equal(rows.find((r) => r.name === "X")?.action.kind, "off")
      for (const name of ["Gmail", "Google Calendar", "Outlook"]) assert.equal(rows.find((r) => r.name === name)?.action.kind, "off")
      assert.equal(rows.find((r) => r.name === "Contacts")?.action.kind, "upload")
      assert.equal(composioOn(), false)
      assert.equal(apifyOn(), false)
      const store = createMemoryStore()
      const { user: u } = await store.createUser({ phone: "+15550001111" })
      await store.upsertAccount({ userId: u.id, provider: "x", externalId: "ca_x" })
      assert.equal(await ensureXNetworkSync(store, u.id), undefined)
      assert.equal((await store.listDueJobs(new Date(Date.now() + 60_000).toISOString())).length, 0)
      assert.match((await sendLinqMessage("x:123", "hi")).messageId, /^blocked-/)
      assert.match((await createLinqGroup(["x:1", "x:2"], "hi")).messageId, /^blocked-/)
      assert.match((await createLinqGroup(["+15550002222", "x:2"], "hi")).chatId, /^blocked-/)
      assert.equal(calls, 0)
      // Sign-up still points new users at contacts, and an old Google job ends quietly.
      assert.match(offerConnections(u, new Date()) ?? "", /add contacts/)
      const texts: string[] = []
      await runGoogleJob(store, u, { google: { gmail: "ca_g", synced: true } } as never, new Date(), { send: async (_to: string, t: string) => { texts.push(t); return { messageId: "m", chatId: "c" } }, group: async () => ({ messageId: "m", chatId: "c" }) } as never)
      assert.deepEqual(texts, [])
      assert.equal(calls, 0)
      // Disconnecting still revokes at Composio.
      await assert.rejects(deleteAccount("ca_g"), /no network/)
      assert.equal(calls, 1)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
