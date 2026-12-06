// How lib/tools/network-data.ts uses Postgres (lib/network/network-store.ts): when it does, what
// a queued change carries, and how a load replaces the network. No database here.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { usesPostgres } from "@/lib/cache"
import { addPerson, fillNetwork, network, networkVersion, personById, privateOwnersOf, toDatabaseOp, type Network } from "@/lib/tools/network-data"

describe("usesPostgres", () => {
  const live = { DATABASE_URL: "postgres://db", npm_lifecycle_event: "start" }

  test("the server uses Postgres once DATABASE_URL is set", () => {
    assert.equal(usesPostgres(live), true)
  })

  test("without DATABASE_URL, under tests, with persistence off, or with STANOS_STORE=memory it keeps the files", () => {
    assert.equal(usesPostgres({ npm_lifecycle_event: "start" }), false)
    assert.equal(usesPostgres({ ...live, npm_lifecycle_event: "test" }), false)
    assert.equal(usesPostgres({ ...live, NODE_TEST_CONTEXT: "child" }), false)
    assert.equal(usesPostgres({ ...live, STANOS_PERSIST: "0" }), false)
    assert.equal(usesPostgres({ ...live, STANOS_STORE: "memory" }), false, "migrate-disk reads the files with a database set")
  })
})

describe("toDatabaseOp", () => {
  const handles = [
    { platform: "email", handle: "kai@example.com", person_id: "kai", url: null },
    { platform: "phone", handle: "+14165550311", person_id: "kai", url: null },
    { platform: "instagram", handle: "kai_demo", person_id: "kai", url: null },
    { platform: "email", handle: "lee@example.com", person_id: "lee", url: null },
  ] as unknown as Network["handles"]

  const owners = privateOwnersOf([
    { user_id: "u", person_id: "kai", platform: "email", handle: "kai@example.com" },
    { user_id: "u", person_id: "kai", platform: "phone", handle: "+14165550311" },
    { user_id: "u", person_id: "lee", platform: "email", handle: "lee@example.com" },
  ])

  test("a connection carries the private email and phone its own user has for the person, and no one else's", () => {
    const op = toDatabaseOp(["connection", { user_id: "u", person_id: "kai", source: "gmail" }], handles, owners)
    assert.deepEqual(op, ["connection", {
      user_id: "u", person_id: "kai", source: "gmail",
      private: [{ platform: "email", handle: "kai@example.com" }, { platform: "phone", handle: "+14165550311" }],
    }])
  })

  test("another user's connection to the same person carries none of them", () => {
    assert.deepEqual(toDatabaseOp(["connection", { user_id: "v", person_id: "kai", source: "ig_scrape" }], handles, owners),
      ["connection", { user_id: "v", person_id: "kai", source: "ig_scrape" }])
  })

  test("a contact's email added for a user is theirs; one added with no owner is no one's", () => {
    addPerson({ id: "pp" } as never, [{ platform: "email", handle: "pp@example.com", person_id: "pp", url: null }] as never, "u1")
    addPerson({ id: "pp" } as never, [{ platform: "email", handle: "guest@example.com", person_id: "pp", url: null }] as never)
    assert.deepEqual(toDatabaseOp(["connection", { user_id: "u1", person_id: "pp", source: "contacts" }])[1], {
      user_id: "u1", person_id: "pp", source: "contacts", private: [{ platform: "email", handle: "pp@example.com" }],
    })
    assert.deepEqual(toDatabaseOp(["connection", { user_id: "u2", person_id: "pp", source: "ig_scrape" }])[1], { user_id: "u2", person_id: "pp", source: "ig_scrape" })
  })

  test("other changes are saved as they were made", () => {
    const follow = ["follow", "a", "b", "x"] as const
    assert.deepEqual(toDatabaseOp([...follow], handles), [...follow])
  })
})

describe("fillNetwork", () => {
  test("replaces the network's rows in place, since other modules hold its arrays", () => {
    const net = { demo_user_id: "", people: [{ id: "old" }], handles: [], follows: [], users: [], connections: [] } as unknown as Network
    const people = net.people
    fillNetwork(net, { people: [{ id: "a" }, { id: "b" }], handles: [], follows: [], users: [], connections: [] } as unknown as Parameters<typeof fillNetwork>[1])
    assert.equal(net.people, people)
    assert.deepEqual(people.map((p) => p.id), ["a", "b"])
  })

  test("lookups see the loaded rows, even when the lists keep their lengths", () => {
    const rows = (id: string) => ({ people: [{ id }], handles: [], follows: [], users: [], connections: [] }) as unknown as Parameters<typeof fillNetwork>[1]
    fillNetwork(network, rows("before"))
    assert.equal(personById("before")?.id, "before")
    fillNetwork(network, rows("after"))
    assert.equal(personById("after")?.id, "after")
    assert.equal(personById("before"), null)
  })

  test("a load changes the network's version, so caches of derived data (reach) are rebuilt", () => {
    const rows = (id: string) => ({ people: [{ id }], handles: [], follows: [], users: [], connections: [] }) as unknown as Parameters<typeof fillNetwork>[1]
    fillNetwork(network, rows("one"))
    const before = networkVersion()
    fillNetwork(network, rows("two"))
    assert.notEqual(networkVersion(), before)
  })
})
