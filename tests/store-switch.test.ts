// getStore() and the network, cache and feedback use one switch (usesPostgres): users in
// Postgres with the network on files, or the other way round, would split one person's data.
import assert from "node:assert/strict"
import { afterEach, describe, test } from "node:test"

const saved = { ...process.env }
afterEach(() => { process.env = { ...saved } })

// As the server runs: not under npm test or node --test.
function asServer(env: Record<string, string | undefined>) {
  delete process.env.NODE_TEST_CONTEXT
  delete process.env.STANOS_PERSIST
  delete process.env.STANOS_STORE
  process.env.npm_lifecycle_event = "start"
  Object.assign(process.env, env)
}

describe("getStore", () => {
  test("DATABASE_URL alone keeps the store on files, as it keeps the network", async () => {
    const { getStore } = await import("@/lib/db/memory")
    const { postgresStore } = await import("@/lib/db/postgres-store")
    asServer({ DATABASE_URL: "postgres://postgres:pg@localhost:1/none", STANOS_DATA_DIR: "/nonexistent-stanos" })
    assert.notEqual(getStore(), postgresStore())
  })

  test("STANOS_STORE=postgres with DATABASE_URL puts the store in Postgres", async () => {
    const { getStore } = await import("@/lib/db/memory")
    const { postgresStore } = await import("@/lib/db/postgres-store")
    asServer({ DATABASE_URL: "postgres://postgres:pg@localhost:1/none", STANOS_STORE: "postgres" })
    assert.equal(getStore(), postgresStore())
  })

  test("STANOS_STORE=postgres without DATABASE_URL stops rather than run on files", async () => {
    const { getStore } = await import("@/lib/db/memory")
    asServer({ STANOS_STORE: "postgres" })
    delete process.env.DATABASE_URL
    assert.throws(() => getStore(), /STANOS_STORE=postgres needs DATABASE_URL/)
  })
})
