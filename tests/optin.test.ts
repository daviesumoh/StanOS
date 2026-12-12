// Opting in after sign-up, seeing what Moot knows, disconnecting, and the web login.
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
process.env.STANOS_PAID_INGEST = "on" // these tests cover the paid connectors themselves

// Web accounts go to a fresh folder, so a second run doesn't find the first run's.
process.env.STANOS_DATA_DIR = mkdtempSync(path.join(tmpdir(), "stanos-optin-"))

process.env.COMPOSIO_API_KEY = "test-key"
delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY
// Composio stand-in: a session, then a link per toolkit; DELETE succeeds.
const calls: string[] = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  const u = String(url)
  if (!u.includes("composio.dev")) return realFetch(url as never, init as never)
  calls.push(`${init?.method ?? "GET"} ${u.replace(/^.*\/api/, "")}`)
  const body = init?.body ? JSON.parse(init.body) as { toolkit?: string } : {}
  const json = u.endsWith("/tool_router/session") ? { session_id: "s1" }
    : u.endsWith("/link") ? { redirect_url: `https://connect.example/${body.toolkit}`, connected_account_id: `ca_${body.toolkit}` }
    : {}
  return { ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) }
}) as typeof fetch

async function setup() {
  const { createMemoryStore } = await import("@/lib/db/memory")
  const { handleInbound } = await import("@/lib/gateway/handle-inbound")
  const store = createMemoryStore()
  const send = async () => ({ messageId: "m", chatId: "c" })
  let n = 0
  const say = async (from: string, text: string) => {
    const id = `o${++n}-${Math.random()}`
    const r = await handleInbound({ store, deliveryId: id, send, group: send, now: new Date(), message: { eventId: id, messageId: id, chatId: `chat-${from}`, isGroup: false, from, text, sentAt: new Date().toISOString() } })
    return r.status === "replied" ? r.reply : ""
  }
  return { store, say }
}

describe("opt-in onboarding", () => {
  it("offers Google and Eventbrite once sign-up is done; \"both\" sends both links", async () => {
    const { say } = await setup()
    const me = "+14165559001"
    await say(me, "hi"); await say(me, "Sam Rivera")
    assert.doesNotMatch(await say(me, "sam@example.com"), /password/i)
    const done = await say(me, "skip")
    assert.match(done, /Want better intros\?[^]*\n1\. Google: who you email and meet \(names and dates only, never what you wrote\)/)
    assert.match(done, /3\. Eventbrite: your upcoming tickets/)
    const links = await say(me, "all")
    assert.match(links, /connect\.example\/gmail/)
    assert.match(links, /connect\.example\/googlecalendar/)
    assert.match(links, /connect\.example\/eventbrite/)
    // The offer is answered once; a later "yes" is not read as opting in again.
    assert.doesNotMatch(await say(me, "all"), /connect\.example/)
  })

  it("SKIP connects nothing; a real request goes to the agent instead", async () => {
    const { say } = await setup()
    const me = "+14165559002"
    await say(me, "hi"); await say(me, "Kim Lee"); await say(me, "kim@example.com"); await say(me, "skip")
    const before = calls.length
    assert.match(await say(me, "skip"), /No problem/)
    assert.equal(calls.length, before)
  })

  it("what Moot knows, and disconnect drops only what that source added", async () => {
    const { store, say } = await setup()
    const { addConnection, network, addPerson } = await import("@/lib/tools/network-data")
    const me = "+14165559003"
    await say(me, "hi"); await say(me, "Ana Diaz"); await say(me, "ana@example.com"); await say(me, "skip")
    const user = store.findUserByPhone(me)!
    for (const id of ["p-mail", "p-both"]) addPerson({ id, name: id, bio: null } as never, [])
    addConnection({ user_id: user.id, person_id: "p-mail", source: "gmail", email_count: 4 })
    addConnection({ user_id: user.id, person_id: "p-both", source: "gmail", email_count: 2 })
    addConnection({ user_id: user.id, person_id: "p-both", source: "manual", met_count: 1 })
    store.upsertAccount({ userId: user.id, provider: "gmail", externalId: "ca_gmail" })
    assert.match(await say(me, "what do you know about me?"), /Google: connected\. 2 people you email/)
    assert.match(await say(me, "disconnect google"), /Google is disconnected.*\(2 people\)/)
    const mine = network.connections.filter((c) => c.user_id === user.id)
    assert.deepEqual(mine.map((c) => c.person_id), ["p-both"])
    assert.equal((mine[0] as unknown as { email_count: number }).email_count, 0)
    assert.ok(calls.some((c) => c === "DELETE /v3/connected_accounts/ca_gmail"))
    assert.match(await say(me, "what do you know about me"), /Google: not connected/)
  })

  it("web login asks for a password only when wanted", async () => {
    const { store, say } = await setup()
    const me = "+14165559004"
    await say(me, "hi"); await say(me, "Lee Park"); await say(me, "lee@example.com"); await say(me, "skip"); await say(me, "skip")
    assert.match(await say(me, "web login"), /password for lee@example\.com/)
    assert.match(await say(me, "short"), /8 characters/)
    assert.match(await say(me, "long-enough-pw"), /^Done\./)
    assert.ok(store.findUserByPhone(me)?.password_hash)
  })

  it("offers Google once when there's no way in", async () => {
    const { noPathNudge } = await import("@/lib/onboarding/optin")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const store = createMemoryStore()
    const user = { id: "u-nudge", person_id: "p-nudge", phone: "+1", name: "N" } as never
    assert.match((await noPathNudge(store, user, "I found @x, and nobody in your network is connected to them yet.")) ?? "", /connect google/)
    assert.equal(await noPathNudge(store, user, "I found @y, and nobody in your network is connected to them yet."), null)
  })
})

describe("opt-in answers", () => {
  it("only pure picks count", async () => {
    const { routeOptin, offerConnections } = await import("@/lib/onboarding/optin")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const store = createMemoryStore()
    const user = { id: "u-pick", person_id: "p-pick", phone: "+1", name: "P" } as never
    for (const t of ["disconnect google", "is google safe?", "what about my calendar"]) {
      offerConnections(user, new Date())
      assert.equal(await routeOptin(store, user, t, new Date()), null, t)
    }
    offerConnections(user, new Date())
    assert.match(await routeOptin(store, user, "3", new Date()) ?? "", /connect\.example\/eventbrite/)
  })
})

describe("offer option 3", () => {
  it("\"3\" sends the contacts how-to; \"all\" sends every link plus it", async () => {
    const { routeOptin, offerConnections } = await import("@/lib/onboarding/optin")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const store = createMemoryStore()
    const user = { id: "u-three", person_id: "p-three", phone: "+1", name: "T" } as never
    offerConnections(user, new Date())
    assert.match(await routeOptin(store, user, "4", new Date()) ?? "", /^Want me to know who's in your phone\?/)
    offerConnections(user, new Date())
    const all = await routeOptin(store, user, "all", new Date()) ?? ""
    assert.match(all, /connect\.example\/gmail[^]*connect\.example\/eventbrite[^]*Open Contacts and tap Lists/)
  })
})

describe("offer picks, Outlook", () => {
  it("\"outlook\" and \"2\" start Outlook; \"both\" isn't everything", async () => {
    const { routeOptin, offerConnections } = await import("@/lib/onboarding/optin")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const store = createMemoryStore()
    const user = { id: "u-ol", person_id: "p-ol", phone: "+1", name: "O" } as never
    for (const t of ["outlook", "2", "connect outlook"]) {
      offerConnections(user, new Date())
      assert.match(await routeOptin(store, user, t, new Date()) ?? "", /connect\.example\/outlook/, t)
    }
    offerConnections(user, new Date())
    assert.equal(await routeOptin(store, user, "both", new Date()), null)
  })
})
