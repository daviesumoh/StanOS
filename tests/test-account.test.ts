import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { seedTestNetwork } from "@/lib/account/test-network"
import { createMemoryStore } from "@/lib/db/memory"

describe("test account network", () => {
  it("fills connections, people, and intro threads once", () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+19057515666" })
    store.updateUser(user.id, { name: "Rohan Gottipati", email: "rohan.gottipati@gmail.com" })
    const row = store.findUserByPhone("+19057515666")
    assert.ok(row)

    assert.equal(seedTestNetwork(store, row), true)
    assert.equal(seedTestNetwork(store, row), false)

    const snap = store.snapshot()
    const mine = snap.intros.filter((intro) => intro.user_id === row.id)
    assert.deepEqual(
      store.listAccounts(row.id).map((account) => account.provider).sort(),
      ["contacts", "instagram", "linkedin", "stan", "x"],
    )
    assert.equal(mine.length, 9)
    assert.deepEqual(
      mine.map((intro) => intro.status).sort(),
      ["asking_friend", "asking_target", "connected", "declined", "expired", "proposed", "proposed", "proposed", "waiting_target"],
    )
    assert.equal(snap.people.filter((person) => person.name === "Jess Chen" && person.city === "Toronto").length, 1)
    assert.equal(snap.people.filter((person) => person.name === "Lena Park" && person.org === "Cohere").length, 1)
    assert.equal(store.listHandles(row.person_id).some((handle) => handle.platform === "instagram" && handle.handle === "rohang"), true)
    assert.equal(store.listHandles(row.person_id).some((handle) => handle.platform === "x" && handle.handle === "rohannn"), true)
    const stan = snap.messages.find((message) => message.linq_message_id === "seed-stan-3")
    assert.equal(stan?.intro_id ?? null, null)
    assert.match(stan?.body ?? "", /Lena, Avery/)
    assert.equal(snap.messages.find((message) => message.linq_message_id === "seed-jess-2")?.created_at, "2026-12-05T16:03:00.000Z")
    assert.equal(snap.messages.filter((message) => message.intro_id).length > 0, true)
  })
})
