// The Postgres store (lib/db/postgres-store.ts) keeps each kind of user address in its own
// users column (lib/db/user-address.ts), as the network's saves do, so a user signed up by text,
// X or the web is the same row whichever side finds them. Each test rolls back.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { createPostgresStore } from "@/lib/db/postgres-store"
import { applyNetworkOps } from "@/lib/network/network-store"

const sql = db()
after(() => sql.end())

const rollback = new Error("rollback")
async function withStore(run: (store: ReturnType<typeof createPostgresStore>, tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(sql.begin(async (tx) => { await run(createPostgresStore(tx), tx); throw rollback }), (e) => {
    if (e !== rollback) throw e
    return true
  })
}

const WEB = "ab".repeat(16)
const columns = (tx: postgres.TransactionSql, id: string) =>
  tx<{ phone: string | null; imessage_email: string | null; x_user_id: string | null; web_token: string | null }[]>`
    select phone, imessage_email, x_user_id, web_token from users where id = ${id}`

describe("postgres store user addresses", () => {
  test("each kind of address is saved in its own column and read back as the app's string", async () => {
    await withStore(async (store, tx) => {
      const cases = [
        ["+14165550188", { phone: "+14165550188", imessage_email: null, x_user_id: null, web_token: null }],
        ["Wren@iCloud.com", { phone: null, imessage_email: "wren@icloud.com", x_user_id: null, web_token: null }],
        ["x:1234567890", { phone: null, imessage_email: null, x_user_id: "1234567890", web_token: null }],
        [`web:${WEB}`, { phone: null, imessage_email: null, x_user_id: null, web_token: WEB }],
      ] as const
      for (const [address, row] of cases) {
        const { user } = await store.createUser({ phone: address })
        assert.deepEqual({ ...(await columns(tx, user.id))[0] }, row, address)
        assert.equal(user.phone, address.toLowerCase().startsWith("wren") ? "wren@icloud.com" : address)
        assert.equal((await store.findUserByPhone(address))?.id, user.id, `found again by ${address}`)
        assert.equal((await store.createUser({ phone: address })).user.id, user.id, `not created twice: ${address}`)
      }
    })
  })

  test("a user the network saved by X id is the one the store finds, and the other way round", async () => {
    await withStore(async (store, tx) => {
      const [p] = await tx<{ id: string }[]>`insert into people (name) values ('Xavi') returning id`
      const id = crypto.randomUUID()
      assert.deepEqual((await applyNetworkOps(tx, [["user", { id, person_id: p.id, phone: "x:998877", name: "Xavi" }]])).refused, [])
      assert.equal((await store.findUserByPhone("x:998877"))?.id, id)
      const { user } = await store.createUser({ phone: "x:112233" })
      assert.equal((await tx`select id from users where x_user_id = '112233'`)[0].id, user.id)
    })
  })

  test("adopting a user by address finds them in their column; forgetting removes them", async () => {
    await withStore(async (store, tx) => {
      const { user } = await store.createUser({ phone: "x:5550001" })
      const adopted = await store.adoptUser({ phone: "x:5550001", personId: crypto.randomUUID(), name: "Again" })
      assert.equal(adopted.id, user.id)
      assert.equal(await store.forgetPhone("x:5550001"), 1)
      assert.equal(await store.findUserByPhone("x:5550001"), null)
      assert.equal((await tx`select count(*)::int as n from users where x_user_id = '5550001'`)[0].n, 0)
    })
  })

  test("an address that is none of the four finds no one and can't be saved", async () => {
    await withStore(async (store) => {
      assert.equal(await store.findUserByPhone("not an address"), null)
      assert.equal(await store.forgetPhone("not an address"), 0)
      await assert.rejects(async () => { await store.createUser({ phone: "x:abc" }) }, (e: unknown) => (e as { code?: string }).code === "22023")
    })
  })
})
