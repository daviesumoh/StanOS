// The tools after the network is loaded from Postgres (fillNetwork): every user's contact emails
// and phones sit in one handles list, so the tools must check whose they are, and users loaded
// after the tools module was imported must still count as users.
import assert from "node:assert/strict"
import { describe, test } from "node:test"

delete process.env.STANOS_NETWORK
process.env.STANOS_PERSIST = "0"

const person = (id: string, name: string) => ({ id, name, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: null })
const tie = (user_id: string, person_id: string, sources: string[], over: Record<string, unknown> = {}) => ({
  user_id, person_id, sources, i_follow: false, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0,
  met_count: 0, last_met_at: null, email_count: 0, last_email_at: null, phone: null, topics: [], label: null, updated_at: null, ...over,
})

async function loadAsFromPostgres() {
  const { fillNetwork } = await import("@/lib/tools/network-data")
  const { network } = await import("@/lib/tools/network-data")
  fillNetwork(network, {
    people: [person("pl-alice", "Alice"), person("pl-bob", "Bob"), person("pl-tara", "Tara Lindqvist")],
    handles: [
      { platform: "instagram", handle: "tara.makes", person_id: "pl-tara", url: null },
      { platform: "phone", handle: "+14165550199", person_id: "pl-tara", url: null },
      { platform: "email", handle: "tara@studio-example.com", person_id: "pl-tara", url: null },
    ],
    follows: [],
    users: [
      { id: "pl-u-alice", person_id: "pl-alice", phone: "+14165550101", name: "Alice", city: null, created_at: null },
      { id: "pl-u-bob", person_id: "pl-bob", phone: "+14165550102", name: "Bob", city: null, created_at: null },
    ],
    connections: [
      tie("pl-u-alice", "pl-tara", ["ig_scrape"], { i_follow: true }),
      tie("pl-u-bob", "pl-tara", ["contacts", "gmail"], { phone: "+14165550199", email_count: 4 }),
      tie("pl-u-alice", "pl-bob", ["contacts"]),
    ],
    owners: [
      { user_id: "pl-u-bob", person_id: "pl-tara", platform: "phone", handle: "+14165550199" },
      { user_id: "pl-u-bob", person_id: "pl-tara", platform: "email", handle: "tara@studio-example.com" },
    ],
  } as never)
}

describe("tools after a load from Postgres", () => {
  // First: it needs the tools module imported before any load, as instrumentation does.
  test("users loaded after the tools were imported count as users", async () => {
    const { callStub } = await import("@/lib/tools/stubs")
    await loadAsFromPostgres()
    const found = await callStub("lookup_person", { userId: "pl-u-alice", now: new Date() }, { name: "Bob" } as never) as unknown as { people: { id: string; is_user: boolean }[] }
    assert.deepEqual(found.people.map((p) => [p.id, p.is_user]), [["pl-bob", true]])
  })

  test("lookup_person matches a phone or email only for the user whose contact it is", async () => {
    await loadAsFromPostgres()
    const { callStub } = await import("@/lib/tools/stubs")
    const lookup = async (userId: string, handle: string) =>
      ((await callStub("lookup_person", { userId, now: new Date() }, { handle } as never)) as unknown as { people: { id: string }[] }).people.map((p) => p.id)
    assert.deepEqual(await lookup("pl-u-alice", "+14165550199"), [], "Alice follows Tara, but the number is Bob's contact")
    assert.deepEqual(await lookup("pl-u-alice", "TARA@studio-example.com"), [])
    assert.deepEqual(await lookup("pl-u-bob", "+14165550199"), ["pl-tara"])
    assert.deepEqual(await lookup("pl-u-bob", "tara@studio-example.com"), ["pl-tara"])
    assert.deepEqual(await lookup("pl-u-alice", "@tara.makes"), ["pl-tara"], "her public handle still finds her")
  })

  test("my_network shows a contact's email domain only to the user it came from", async () => {
    await loadAsFromPostgres()
    const { callStub } = await import("@/lib/tools/stubs")
    const domain = async (userId: string) =>
      ((await callStub("my_network", { userId, now: new Date() }, {} as never)) as unknown as { people: { id: string; tie?: { email_domain: string | null } }[] })
        .people.find((p) => p.id === "pl-tara")?.tie?.email_domain
    assert.equal(await domain("pl-u-alice"), null)
    assert.equal(await domain("pl-u-bob"), "studio-example.com")
  })

  test("the graph uses existing imported contacts after a database load, scoped to their owner", async () => {
    await loadAsFromPostgres()
    const { myNetwork } = await import("@/lib/tools/stubs")
    const { networkPeople } = await import("@/lib/account/network-people")
    const { graphFromNetwork, demoGraph } = await import("@/components/ui/living-graph-data")
    const graphFor = (userId: string) => graphFromNetwork("You", networkPeople([], myNetwork({ userId }, { limit: 360 }, 360).people), [])
    assert.deepEqual(graphFor("pl-u-alice").nodes.map((node) => node.name).sort(), ["Bob", "Tara Lindqvist", "You"])
    assert.deepEqual(graphFor("pl-u-bob").nodes.map((node) => node.name).sort(), ["Tara Lindqvist", "You"])
    assert.deepEqual(graphFor("existing-without-contacts"), demoGraph())
  })

  test("the friend's intro email goes to an address from their own contacts, not another user's", async () => {
    const { fillNetwork, network } = await import("@/lib/tools/network-data")
    fillNetwork(network, {
      people: [person("pl-alice", "Alice"), person("pl-bob", "Bob"), person("pl-carol", "Carol"), person("pl-tara", "Tara Lindqvist")],
      handles: [
        { platform: "email", handle: "tara@studio-example.com", person_id: "pl-tara", url: null },
        { platform: "email", handle: "tara.l@personal-example.com", person_id: "pl-tara", url: null },
      ],
      follows: [],
      users: [
        { id: "pl-u-alice", person_id: "pl-alice", phone: "+14165550101", name: "Alice", city: null, created_at: null },
        { id: "pl-u-bob", person_id: "pl-bob", phone: "+14165550102", name: "Bob", city: null, created_at: null },
        { id: "pl-u-carol", person_id: "pl-carol", phone: "+14165550103", name: "Carol", city: null, created_at: null },
      ],
      connections: [
        tie("pl-u-bob", "pl-tara", ["gmail"], { email_count: 4 }),
        tie("pl-u-carol", "pl-tara", ["gmail"], { email_count: 2 }),
        tie("pl-u-alice", "pl-carol", ["contacts"]),
      ],
      owners: [
        { user_id: "pl-u-bob", person_id: "pl-tara", platform: "email", handle: "tara@studio-example.com" },
        { user_id: "pl-u-carol", person_id: "pl-tara", platform: "email", handle: "tara.l@personal-example.com" },
      ],
    } as never)
    const { createMemoryStore } = await import("@/lib/db/memory")
    const { blankIntro, openIntro } = await import("@/lib/intros/flow")
    const { cacheGet } = await import("@/lib/cache")
    const store = createMemoryStore()
    store.adoptUser({ phone: "+14165550101", personId: "pl-alice", name: "Alice", userId: "pl-u-alice" })
    const request = store.insertRequest({ userId: "pl-u-alice", text: "a designer" })
    const intro = store.insertIntro({ ...blankIntro({ id: "i-tara", userId: "pl-u-alice", requestId: request.id, path: { intro_id: "", friend_id: "pl-carol", target_id: "pl-tara", score: 1, reason: "" } }), status: "asking_target", friend_answer: "yes", target_answer: "yes" } as never)
    const sent: string[] = []
    const messenger = { send: async (to: string, text: string) => { sent.push(`${to}: ${text}`); return { messageId: "m", chatId: "c" } }, group: async () => { throw new Error("no group") } }
    await openIntro({ store, intro, messenger })
    const code = sent.find((l) => l.startsWith("+14165550103: "))?.match(/\/m\/([0-9a-f]+)$/)?.[1]
    assert.ok(code, sent.join("\n"))
    const mailto = decodeURIComponent(cacheGet<string>("mailto", code!) ?? "")
    assert.match(mailto, /^mailto:tara\.l@personal-example\.com\?/)
    assert.doesNotMatch(mailto, /studio-example/)
  })
})
