import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { disconnectProvider, isDisconnectProvider } from "@/lib/account/disconnect"
import { cacheGet, cacheSet } from "@/lib/cache"
import { createMemoryStore } from "@/lib/db/memory"
import { addConnection, network } from "@/lib/tools/network-data"

describe("account disconnect", () => {
  it("removes only the owner's selected source and preserves other sources and users", async () => {
    const store = createMemoryStore()
    const { user: owner } = store.createUser({ phone: "+14165550881" })
    const { user: other } = store.createUser({ phone: "+14165550882" })
    for (const user of [owner, other]) {
      store.upsertAccount({ userId: user.id, provider: "import:instagram", externalId: "2" })
      addConnection({ user_id: user.id, person_id: "disconnect-shared", source: "ig_export" })
    }
    store.upsertAccount({ userId: owner.id, provider: "import:linkedin", externalId: "1" })
    addConnection({ user_id: owner.id, person_id: "disconnect-shared", source: "linkedin" })
    addConnection({ user_id: owner.id, person_id: "disconnect-only-ig", source: "ig_export" })

    assert.equal(await disconnectProvider(store, owner.id, "instagram"), true)
    assert.deepEqual(store.listAccounts(owner.id).map((row) => row.provider), ["import:linkedin"])
    assert.equal(store.listAccounts(other.id)[0].provider, "import:instagram")
    assert.deepEqual(network.connections.find((row) => row.user_id === owner.id && row.person_id === "disconnect-shared")?.sources, ["linkedin"])
    assert.equal(network.connections.some((row) => row.user_id === owner.id && row.person_id === "disconnect-only-ig"), false)
    assert.deepEqual(network.connections.find((row) => row.user_id === other.id && row.person_id === "disconnect-shared")?.sources, ["ig_export"])
    assert.equal(await disconnectProvider(store, owner.id, "instagram"), false)
  })

  it("clears the owner's cached Stan store and refuses unsupported providers", async () => {
    const store = createMemoryStore()
    const { user } = store.createUser({ phone: "+14165550883" })
    store.upsertAccount({ userId: user.id, provider: "stan", externalId: "https://stan.store/test" })
    cacheSet("stan-store", user.id, { username: "test" }, null)
    cacheSet("stan-store", "another-user", { username: "keep" }, null)
    assert.equal(await disconnectProvider(store, user.id, "stan"), true)
    assert.equal(cacheGet("stan-store", user.id), undefined)
    assert.deepEqual(cacheGet("stan-store", "another-user"), { username: "keep" })
    assert.deepEqual(store.listAccounts(user.id), [])
    for (const provider of ["gmail", "__proto__", "constructor", ""]) assert.equal(isDisconnectProvider(provider), false)
  })
})
