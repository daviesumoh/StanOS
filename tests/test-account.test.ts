import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { TEST_CROWD, isTestAccountEmail, seedTestNetwork } from "@/lib/account/test-network"
import { STAN_CONNECTORS } from "@/lib/network/stan-people"
import { createMemoryStore } from "@/lib/db/memory"

describe("test account network", () => {
  it("never seeds anyone but the developer account", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550123" })
    store.updateUser(user.id, { name: "Someone Else", email: "someone.else@gmail.com" })
    const row = store.findUserByPhone("+14165550123")
    assert.ok(row)
    assert.equal(await seedTestNetwork(store, row), false)
    assert.equal(store.snapshot().intros.length, 0)
    assert.equal(store.listAccounts(row.id).length, 0)
    store.upsertPerson({ id: "stranger", name: "Not yours", bio: null, city: null, org: null, role: null, refreshed_at: null })
    const rows = store.accountRows(row.id)
    assert.equal(rows.people.length, 0)
    assert.equal(rows.intros.length, 0)
    assert.equal(store.snapshot().people.some((person) => person.name === "Not yours"), true)
    assert.equal(isTestAccountEmail("someone.else@gmail.com"), false)
    assert.equal(isTestAccountEmail(null), false)
    assert.equal(isTestAccountEmail("  Rohan.Gottipati@Gmail.com "), true)
  })

  it("fills connections, people, and intro threads once", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+19057515666" })
    store.updateUser(user.id, { name: "Rohan Gottipati", email: "rohan.gottipati@gmail.com" })
    const row = store.findUserByPhone("+19057515666")
    assert.ok(row)

    assert.equal(await seedTestNetwork(store, row), true)
    assert.equal(await seedTestNetwork(store, row), false)
    assert.equal(await seedTestNetwork(store, row), false)

    const snap = store.snapshot()
    // The last row is a hidden marker that records the second wave was written.
    const mine = snap.intros.filter((intro) => intro.user_id === row.id && intro.status !== "skipped")
    assert.deepEqual(
      store.listAccounts(row.id).map((account) => account.provider).sort(),
      ["contacts", "import:contacts", "import:instagram", "import:linkedin", "instagram", "linkedin", "stan", "x"],
    )
    assert.equal(mine.length, 21, "no duplicates after seeding three times")
    const statuses = new Set(mine.map((intro) => intro.status))
    for (const status of ["proposed", "reviewing", "approved", "asking_friend", "asking_target", "waiting_target", "connected", "declined", "expired"] as const) {
      assert.ok(statuses.has(status), `an example of ${status}`)
    }
    assert.ok(mine.some((intro) => intro.friend_id === null && intro.channel === "manual"), "one introduction you send yourself")
    assert.ok(mine.some((intro) => intro.channel === "x_dm"), "one that goes out as an X message")
    assert.equal(new Set(mine.map((intro) => intro.friend_id).filter(Boolean)).size >= 10, true, "enough connectors to form hubs")
    assert.equal(snap.people.filter((person) => person.name === "Jess Chen" && person.city === "Toronto").length, 1)
    assert.equal(snap.people.filter((person) => person.name === "Lena Park" && person.org === "Cohere").length, 1)
    assert.equal(store.listHandles(row.person_id).some((handle) => handle.platform === "instagram" && handle.handle === "rohang"), true)
    assert.equal(store.listHandles(row.person_id).some((handle) => handle.platform === "x" && handle.handle === "rohannn"), true)
    const stan = snap.messages.find((message) => message.linq_message_id === "seed-stan-3")
    assert.equal(stan?.intro_id ?? null, null)
    assert.match(stan?.body ?? "", /Lena, Avery/)
    assert.equal(snap.messages.find((message) => message.linq_message_id === "seed-jess-2")?.created_at, "2026-12-05T16:03:00.000Z")
    assert.equal(snap.messages.filter((message) => message.intro_id).length > 0, true)
    assert.equal(snap.handles.filter((handle) => handle.handle.startsWith("stan-")).length, TEST_CROWD + STAN_CONNECTORS.length)
    assert.equal(snap.people.filter((person) => person.name === "Ruby Lightbourn").length, 1)
    assert.equal(snap.people.filter((person) => person.name === "Valerie Choe").length, 1)
    assert.equal(snap.intros.filter((intro) => intro.reason === "Crowd marker.").length, 1)
  })
})
