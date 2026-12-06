// Gmail contacts: found by search, never shown to the AI, and introduced by email from the friend.
import assert from "node:assert/strict"
import { describe, it } from "node:test"

const [LUKE, ROHAN, DAVIES] = ["+14165556001", "+14165556002", "+14165556003"]
process.env.STANOS_DEMO_TEAM = `luke=${LUKE},rohan=${ROHAN},davies=${DAVIES}`
delete process.env.STANOS_NETWORK
delete process.env.LINQ_API_KEY

describe("contacts from Gmail", () => {
  it("company from a work email, not from personal mail", async () => {
    const { orgFromEmail } = await import("@/lib/sync/google")
    assert.equal(orgFromEmail("maya@glossier.com"), "Glossier")
    assert.equal(orgFromEmail("jo@studio.co.uk"), "Studio")
    assert.equal(orgFromEmail("sam@gmail.com"), null)
    assert.equal(orgFromEmail("kim@utoronto.edu"), null)
  })

  it("search finds them by name or company; the AI never sees the email", async () => {
    const { saveContacts } = await import("@/lib/sync/google")
    const { contact } = await import("@/lib/ingest/types")
    const { callStub } = await import("@/lib/tools/stubs")
    const { network } = await import("@/lib/tools/network-data")
    const rohan = network.users.find((u) => u.phone === ROHAN)!
    saveContacts(rohan.id, new Set(), [{ ...contact("gmail", { name: "Maya Artiste", emails: ["maya@glowmakeup.com"] }), email_count: 20 } as never], "gmail")
    // A stranger can't find someone known only from Rohan's Gmail; Luke (Rohan's friend) can.
    const stranger = await callStub("search_people", { userId: "u-stranger", now: new Date() }, { query: "glowmakeup" }) as { people: unknown[] }
    assert.equal(stranger.people.length, 0)
    const lukeId = network.users.find((u) => u.phone === LUKE)!.id
    const found = await callStub("search_people", { userId: lukeId, now: new Date() }, { query: "glowmakeup" }) as { people: { name: string; org: string | null; handles: { platform: string }[] }[] }
    const maya = found.people.find((p) => p.name === "Maya Artiste")
    assert.ok(maya, "found by company")
    assert.equal(maya!.org, "Glowmakeup")
    assert.ok(maya!.handles.every((h) => h.platform !== "email"), "no email shown")
    assert.doesNotMatch(JSON.stringify(found), /maya@glowmakeup\.com/)
  })

  it("a target only reachable by email: the friend gets a ready-to-send intro email", async () => {
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { blankIntro, openIntro } = await import("@/lib/intros/flow")
    const { network } = await import("@/lib/tools/network-data")
    const store = createMemoryStore()
    const luke = network.users.find((u) => u.phone === LUKE)!, rohan = network.users.find((u) => u.phone === ROHAN)!
    store.adoptUser({ phone: LUKE, personId: luke.person_id, name: "Luke", userId: luke.id })
    store.updateUser(luke.id, { email: "luke@example.com" })
    const maya = network.people.find((p) => p.name === "Maya Artiste")!
    const request = store.insertRequest({ userId: luke.id, text: "a makeup artist for a shoot" })
    const intro = store.insertIntro({ ...blankIntro({ id: "i-maya", userId: luke.id, requestId: request.id, path: { intro_id: "", friend_id: rohan.person_id, target_id: maya.id, score: 1, reason: "" } }), status: "asking_target", friend_answer: "yes", target_answer: "yes" } as never)
    const sent: string[] = []
    const messenger = { send: async (to: string, text: string) => { sent.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }, group: async () => { throw new Error("no group") } }
    const toLuke = await openIntro({ store, intro, messenger })
    const toRohan = sent.find((l) => l.startsWith(`${ROHAN}: `)) ?? ""
    assert.match(toRohan, /Maya isn't on StanOS, so I wrote an intro email for you to send \(Luke is cc'd\)/)
    const code = toRohan.match(/\/m\/([0-9a-f]+)$/)?.[1]
    assert.ok(code, toRohan)
    const { cacheGet } = await import("@/lib/cache")
    const mailto = cacheGet<string>("mailto", code!) ?? ""
    assert.match(mailto, /^mailto:maya%40glowmakeup\.com\?cc=luke%40example\.com&subject=Intro%3A%20Maya%20%3C%3E%20Luke&body=/)
    assert.match(decodeURIComponent(mailto), /who'd like to connect about a makeup artist for a shoot|I'd love to introduce you to Luke/)
    assert.match(toLuke, /Rohan is emailing Maya to introduce you, cc'ing you at luke@example\.com/)
    assert.doesNotMatch(toLuke, /glowmakeup/, "Luke never gets Maya's email from StanOS")
  })
})

describe("another user's contacts never decide who your contact is", () => {
  it("same email in two users' Gmail: two people until a StanOS user vouches", async () => {
    const { saveContacts } = await import("@/lib/sync/google")
    const { contact } = await import("@/lib/ingest/types")
    const { network } = await import("@/lib/tools/network-data")
    const c = () => ({ ...contact("gmail", { name: "Jess Doe", emails: ["jess@example.org"] }), email_count: 3 }) as never
    saveContacts("u-alice", new Set(), [c()], "gmail")
    saveContacts("u-bob", new Set(), [c()], "gmail")
    const pid = (u: string) => network.connections.find((x) => x.user_id === u && network.handles.some((h) => h.person_id === x.person_id && h.handle === "jess@example.org"))?.person_id
    assert.ok(pid("u-alice") && pid("u-bob"))
    assert.notEqual(pid("u-alice"), pid("u-bob"))
    // Bob's own re-sync finds his own Jess again.
    saveContacts("u-bob", new Set(), [c()], "gmail")
    assert.equal(network.connections.filter((x) => x.user_id === "u-bob" && x.person_id === pid("u-bob")).length, 1)
  })
})

describe("my_network: your own ties, with how you know them", () => {
  it("recent first, with email domain and dates; companies filled from the domain", async () => {
    const { saveContacts } = await import("@/lib/sync/google")
    const { contact } = await import("@/lib/ingest/types")
    const { callStub } = await import("@/lib/tools/stubs")
    const mk = (name: string, email: string, last: string) => ({ ...contact("gmail", { name, emails: [email] }), email_count: 4, last_email_at: last }) as never
    saveContacts("u-net", new Set(), [mk("Jake Flancer", "jake@rockets.com", "2026-11-01T00:00:00Z"), mk("Ana Old", "ana@gmail.com", "2026-01-01T00:00:00Z")], "gmail")
    const out = await callStub("my_network", { userId: "u-net", now: new Date() }, {}) as unknown as { people: { name: string; org: string | null; tie?: { email_domain: string | null; last_email_at: string | null } }[]; total: number }
    assert.equal(out.total, 2)
    assert.deepEqual(out.people.map((p) => p.name), ["Jake Flancer", "Ana Old"])
    assert.equal(out.people[0].tie?.email_domain, "rockets.com")
    assert.equal(out.people[0].tie?.last_email_at, "2026-11-01T00:00:00Z")
    assert.equal(out.people[0].org, "Rockets")
    assert.doesNotMatch(JSON.stringify(out.people.map((p) => (p as unknown as { handles: unknown }).handles)), /@/)
  })
})
