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
    const found = callStub("lookup_person", { userId: "pl-u-alice", now: new Date() }, { name: "Bob" } as never) as { people: { id: string; is_user: boolean }[] }
    assert.deepEqual(found.people.map((p) => [p.id, p.is_user]), [["pl-bob", true]])
  })

  test("lookup_person matches a phone or email only for the user whose contact it is", async () => {
    await loadAsFromPostgres()
    const { callStub } = await import("@/lib/tools/stubs")
    const lookup = (userId: string, handle: string) =>
      (callStub("lookup_person", { userId, now: new Date() }, { handle } as never) as { people: { id: string }[] }).people.map((p) => p.id)
    assert.deepEqual(lookup("pl-u-alice", "+14165550199"), [], "Alice follows Tara, but the number is Bob's contact")
    assert.deepEqual(lookup("pl-u-alice", "TARA@studio-example.com"), [])
    assert.deepEqual(lookup("pl-u-bob", "+14165550199"), ["pl-tara"])
    assert.deepEqual(lookup("pl-u-bob", "tara@studio-example.com"), ["pl-tara"])
    assert.deepEqual(lookup("pl-u-alice", "@tara.makes"), ["pl-tara"], "her public handle still finds her")
  })

  test("my_network shows a contact's email domain only to the user it came from", async () => {
    await loadAsFromPostgres()
    const { callStub } = await import("@/lib/tools/stubs")
    const domain = (userId: string) =>
      (callStub("my_network", { userId, now: new Date() }, {} as never) as { people: { id: string; tie?: { email_domain: string | null } }[] })
        .people.find((p) => p.id === "pl-tara")?.tie?.email_domain
    assert.equal(domain("pl-u-alice"), null)
    assert.equal(domain("pl-u-bob"), "studio-example.com")
  })

})
