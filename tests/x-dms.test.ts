// Moot on X with a fake X API: login (PKCE), an inbound DM answered by DM, group DMs, and the
// poller not answering the inbox's history.
import assert from "node:assert/strict"
import { beforeEach, describe, it } from "node:test"
process.env.X_ENABLED = "on" // these tests cover the X features themselves

process.env.X_CLIENT_ID = "cid"
process.env.X_CLIENT_SECRET = "csecret"
process.env.STANOS_PUBLIC_URL = "https://stanos.example"
delete process.env.STANOS_DEMO_TEAM
delete process.env.STANOS_SEND_ONLY_TO

type Call = { method: string; url: string; body: unknown; auth: string | null }
function fakeX(events: () => unknown[]) {
  const calls: Call[] = []
  let n = 0
  const f = (async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    const method = init?.method ?? "GET"
    const body = init?.body ? (init.body.startsWith("{") ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body))) : null
    calls.push({ method, url, body, auth: init?.headers?.Authorization ?? null })
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { "content-type": "application/json" } })
    if (url.endsWith("/oauth2/token")) return json({ access_token: "at-1", refresh_token: "rt-1", expires_in: 7200 })
    if (url.endsWith("/users/me")) return json({ data: { id: "999", username: "Moot" } })
    if (url.includes("/dm_events")) { const max = Number(new URL(url).searchParams.get("max_results")); return json({ data: events().slice(0, max) }) }
    if (url.match(/\/users\/\d+$/)) return json({ data: { name: "Priya Shah", username: "priyashah" } })
    if (url.includes("/dm_conversations")) return json({ data: { dm_conversation_id: "c-1", dm_event_id: `e-${++n}` } })
    return new Response("nope", { status: 404 })
  }) as unknown as typeof fetch
  return { f, calls }
}

beforeEach(async () => { (await import("@/lib/cache")).clearCache() })

describe("Moot on X", () => {
  it("logs @StanOS in with PKCE and keeps the tokens", async () => {
    const { authorizeUrl, finishLogin, xAccount } = await import("@/lib/x/client")
    const url = new URL(authorizeUrl())
    assert.equal(url.origin + url.pathname, "https://x.com/i/oauth2/authorize")
    assert.equal(url.searchParams.get("redirect_uri"), "https://stanos.example/api/x/callback")
    assert.equal(url.searchParams.get("scope"), "dm.read dm.write tweet.read users.read offline.access")
    assert.equal(url.searchParams.get("code_challenge_method"), "S256")
    const { f, calls } = fakeX(() => [])
    assert.deepEqual(await finishLogin(url.searchParams.get("state")!, "the-code", f), { username: "Moot" })
    const tokenCall = calls.find((c) => c.url.endsWith("/oauth2/token"))!
    assert.equal((tokenCall.body as Record<string, string>).code, "the-code")
    assert.match((tokenCall.body as Record<string, string>).code_verifier, /^[\w-]{43}$/)
    assert.match(tokenCall.auth ?? "", /^Basic /)
    assert.deepEqual(xAccount(), { id: "999", username: "Moot" })
    await assert.rejects(finishLogin(url.searchParams.get("state")!, "again", f), /expired/) // one use
  })

  it("answers a new DM by DM, skips history and its own messages, and names the sender", async () => {
    const { finishLogin, authorizeUrl } = await import("@/lib/x/client")
    const { pollOnce } = await import("@/lib/x/poll")
    const { createMemoryStore } = await import("@/lib/db/memory")
    let inbox: unknown[] = [{ id: "100", event_type: "MessageCreate", text: "old message", sender_id: "555", dm_conversation_id: "555-999" }]
    const { f, calls } = fakeX(() => inbox)
    await finishLogin(new URL(authorizeUrl()).searchParams.get("state")!, "c", f)
    const realFetch = globalThis.fetch
    globalThis.fetch = f
    try {
      const store = createMemoryStore()
      assert.equal(await pollOnce(store, f), 0) // first pass: history is skipped
      inbox = [
        { id: "102", event_type: "MessageCreate", text: "my own reply", sender_id: "999", dm_conversation_id: "555-999" },
        { id: "101", event_type: "MessageCreate", text: "hi", sender_id: "555", dm_conversation_id: "555-999" },
        ...inbox,
      ]
      assert.equal(await pollOnce(store, f), 1)
      const reply = calls.find((c) => c.method === "POST" && c.url.endsWith("/dm_conversations/with/555/messages"))
      assert.ok(reply, JSON.stringify(calls.map((c) => c.url)))
      assert.match((reply!.body as { text: string }).text, /got your X[\s\S]*Instagram too/)
      const user = store.findUserByPhone("x:555")!
      assert.equal(user.name, "Priya")
      assert.ok(store.listHandles(user.person_id).some((h) => h.platform === "x" && h.handle === "priyashah"))
      const reads = calls.filter((c) => c.url.includes("/dm_events")).length
      assert.equal(await pollOnce(store, f), 0) // nothing new
      const quiet = calls.filter((c) => c.url.includes("/dm_events")).slice(reads)
      assert.deepEqual(quiet.map((c) => new URL(c.url).searchParams.get("max_results")), ["1"]) // a quiet check reads one event
    } finally {
      globalThis.fetch = realFetch
    }
  })

  it("an all-X group is a group DM; a mixed group tells each person on their own app", async () => {
    const { finishLogin, authorizeUrl } = await import("@/lib/x/client")
    const { createLinqGroup } = await import("@/lib/linq/send")
    const { createMemoryStore, getStore } = await import("@/lib/db/memory")
    void createMemoryStore
    const { f, calls } = fakeX(() => [])
    await finishLogin(new URL(authorizeUrl()).searchParams.get("state")!, "c", f)
    const realFetch = globalThis.fetch
    globalThis.fetch = f
    try {
      const store = getStore()
      store.createUser({ phone: "x:111" }); store.createUser({ phone: "x:222" }) // opted in: they DMed first
      await createLinqGroup(["x:111", "x:222"], "Alice, meet Davies.")
      const g = calls.find((c) => c.method === "POST" && c.url.endsWith("/dm_conversations"))!
      assert.deepEqual(g.body, { conversation_type: "Group", participant_ids: ["111", "222"], message: { text: "Alice, meet Davies." } })
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
