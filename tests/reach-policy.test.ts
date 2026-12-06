// The information hierarchy: who you can find, and who StanOS will message for you.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

delete process.env.STANOS_NETWORK
process.env.STANOS_PERSIST = "0"

describe("reach policy", () => {
  it("degrees: own ties 1, a friend's ties and follows 2, a friend's friend's ties 3, others none", async () => {
    const { addPerson, addUser, addConnection, addFollow } = await import("@/lib/tools/network-data")
    const { degreeOf, resetReach, searchable } = await import("@/lib/policy/reach")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const store = createMemoryStore()
    const P = (id: string, handles: { platform: string; handle: string }[] = []) => addPerson({ id, name: id, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: null } as never, handles.map((h) => ({ ...h, person_id: id, url: null })) as never)
    for (const id of ["rp-me", "rp-f", "rp-ff", "rp-t2", "rp-t3", "rp-stranger", "rp-public", "rp-followed"]) P(id, id === "rp-public" ? [{ platform: "instagram", handle: "rp.public" }] : [])
    addUser({ id: "ru-me", person_id: "rp-me", phone: "+15550000001", name: "Me" })
    addUser({ id: "ru-f", person_id: "rp-f", phone: "+15550000002", name: "F" })
    addUser({ id: "ru-ff", person_id: "rp-ff", phone: "+15550000003", name: "FF" })
    addConnection({ user_id: "ru-me", person_id: "rp-f", source: "contacts" })
    addConnection({ user_id: "ru-f", person_id: "rp-t2", source: "gmail", email_count: 3 })
    addConnection({ user_id: "ru-f", person_id: "rp-ff", source: "contacts" })
    addConnection({ user_id: "ru-ff", person_id: "rp-t3", source: "calendar", met_count: 1 })
    addFollow("rp-f", "rp-followed", "instagram")
    resetReach()
    assert.equal(await degreeOf("ru-me", "rp-me", store), 0)
    assert.equal(await degreeOf("ru-me", "rp-f", store), 1)
    assert.equal(await degreeOf("ru-me", "rp-t2", store), 2)
    assert.equal(await degreeOf("ru-me", "rp-followed", store), 2)
    assert.equal(await degreeOf("ru-me", "rp-t3", store), 3)
    assert.equal(await degreeOf("ru-me", "rp-stranger", store), null)
    assert.equal(await searchable("ru-me", "rp-stranger", store), false, "known only privately, out of reach")
    assert.equal(await searchable("ru-me", "rp-public", store), true, "a public account")
    assert.equal(await searchable("ru-me", "rp-t2", store), true)
  })

  it("no cold direct asks, unless they opt in", async () => {
    const { directAskAllowed, setOpenness, resetReach } = await import("@/lib/policy/reach")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const store = createMemoryStore()
    resetReach()
    assert.equal(await directAskAllowed("ru-me", "rp-f", store), true)
    assert.equal(await directAskAllowed("ru-me", "rp-ff", store), false)
    assert.match(setOpenness("rp-ff", "open to intros"), /can now ask to meet you/)
    assert.equal(await directAskAllowed("ru-me", "rp-ff", store), true)
    setOpenness("rp-ff", "closed to intros")
    assert.equal(await directAskAllowed("ru-me", "rp-ff", store), false)
  })

  it("at most 10 new asks a day", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { blankIntro, sendAsk } = await import("@/lib/intros/flow")
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+15550000009" })
    const req = store.insertRequest({ userId: user.id, text: "x" })
    const now = new Date()
    for (let i = 0; i < 10; i++) store.insertIntro({ ...blankIntro({ id: `cap-${i}`, userId: user.id, requestId: req.id, path: { intro_id: "", friend_id: `pf-${i}`, target_id: `pt-${i}`, score: 1, reason: "" } }), friend_asked_at: now.toISOString(), user_yes_at: now.toISOString() } as never)
    const next = store.insertIntro({ ...blankIntro({ id: "cap-11", userId: user.id, requestId: req.id, path: { intro_id: "", friend_id: "pf-x", target_id: "pt-x", score: 1, reason: "" } }), user_yes_at: now.toISOString() } as never)
    const r = await sendAsk({ store, intro: next, to: "friend", draft: "hi", messenger: { send: async () => ({ messageId: "m", chatId: "c" }), group: async () => ({ messageId: "g", chatId: "g" }) }, now })
    assert.match(r.text, /10 asks today/)
    assert.equal(store.findIntro("cap-11")?.friend_asked_at ?? null, null)
  })
})

describe("reach policy, review bypasses", () => {
  it("lookup by email or company can't find or confirm someone else's private contact", async () => {
    const { addPerson, addConnection } = await import("@/lib/tools/network-data")
    const { callStub } = await import("@/lib/tools/stubs")
    const { resetReach } = await import("@/lib/policy/reach")
    addPerson({ id: "rp-secret", name: "Maya Secret", bio: null, city: null, followers: null, org: "Secretco", role: null, refreshed_at: null } as never, [{ platform: "email", handle: "maya@secretco.com", person_id: "rp-secret", url: null } as never])
    addConnection({ user_id: "ru-ff", person_id: "rp-secret", source: "gmail", email_count: 2 })
    resetReach()
    for (const q of [{ handle: "maya@secretco.com" }, { handle: "maya@secretco.com", org: "Secret" }, { name: "Maya Secret" }, { org: "Secretco" }]) {
      const r = await callStub("lookup_person", { userId: "ru-stranger", now: new Date() }, q as never) as { people: unknown[] }
      assert.equal(r.people.length, 0, JSON.stringify(q))
    }
    const pub = await callStub("lookup_person", { userId: "ru-stranger", now: new Date() }, { handle: "@rp.public" } as never) as { people: unknown[] }
    assert.equal(pub.people.length, 1, "a public account is still findable by its handle")
  })

  it("cards and groups only for people you or a friend know, with one answer for everyone else", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { cardCommand, groupCommand } = await import("@/lib/cards/cards")
    const { resetReach } = await import("@/lib/policy/reach")
    const store = createMemoryStore()
    resetReach()
    const stranger = { id: "ru-lonely", person_id: "rp-lonely", phone: "+15550000099", name: "Lonely" } as never
    const sent: string[] = []
    const messenger = { send: async (to: string, t: string) => { sent.push(`${to}: ${t}`); return { messageId: "m", chatId: "c" } }, group: async () => ({ messageId: "g", chatId: "g" }) }
    assert.match(await cardCommand(store, stranger, "card for @rp.public"), /only make an intro card for someone you or a friend know/)
    assert.match(await cardCommand(store, stranger, "card for Maya Secret"), /only make an intro card for someone you or a friend know/, "no 'isn't on StanOS yet' leak")
    assert.match(await groupCommand(store, stranger, "group with FF", messenger), /only start a group with someone you or a friend know/)
    assert.equal(sent.length, 0)
  })

  it("daily caps", async () => {
    const { underDailyCap } = await import("@/lib/policy/reach")
    const now = new Date("2026-12-06T12:00:00Z")
    for (let i = 0; i < 5; i++) assert.equal(underDailyCap("t", "k", 5, now), true)
    assert.equal(underDailyCap("t", "k", 5, now), false)
    assert.equal(underDailyCap("t", "k", 5, new Date("2026-12-07T12:00:00Z")), true)
  })
})

describe("reach policy, second review", () => {
  it("a friend-of-friend's private email never finds them; their public text does", async () => {
    const { addConnection } = await import("@/lib/tools/network-data")
    const { callStub } = await import("@/lib/tools/stubs")
    const { resetReach } = await import("@/lib/policy/reach")
    addConnection({ user_id: "ru-me", person_id: "rp-ff", source: "contacts" }) // ru-ff's contacts (rp-secret) are now degree 2 for ru-me
    resetReach()
    const byEmail = await callStub("lookup_person", { userId: "ru-me", now: new Date() }, { handle: "MAYA@secretco.com" } as never) as { people: unknown[] }
    assert.equal(byEmail.people.length, 0)
    const search = await callStub("search_people", { userId: "ru-me", now: new Date() }, { query: "secretco.com" } as never) as { people: unknown[] }
    assert.equal(search.people.length, 0)
    const byOrg = await callStub("search_people", { userId: "ru-me", now: new Date() }, { query: "secretco" } as never) as { people: { name: string }[] }
    assert.deepEqual(byOrg.people.map((p) => p.name), ["Maya Secret"], "company is profile text")
  })
})

describe("reach policy in hybrid search", () => {
  it("search_people leaves out someone out of reach, even when their bio matches", async () => {
    const { addPerson, addFollow } = await import("@/lib/tools/network-data")
    const { resetReach } = await import("@/lib/policy/reach")
    const { runTool } = await import("@/lib/tools/live")
    const { hashEmbedder } = await import("@/lib/embed/embedder.ts")
    const { createMemoryStore } = await import("@/lib/db/memory")
    const P = (id: string) => addPerson({ id, name: id, bio: "Glassblower and kiln builder", city: null, followers: null, org: null, role: null, refreshed_at: null } as never, [])
    P("rp-glass-near") // rp-f follows them: degree 2
    P("rp-glass-far") // nobody's tie, no public handle: out of reach
    addFollow("rp-f", "rp-glass-near", "instagram")
    resetReach()
    const out = await runTool(createMemoryStore(), { userId: "ru-me", now: new Date() }, "search_people", { query: "glassblower kiln" }, { embedder: hashEmbedder() })
    const ids = out.people.map((p) => p.id)
    assert.ok(ids.includes("rp-glass-near"))
    assert.ok(!ids.includes("rp-glass-far"), "out of reach")
  })
})
