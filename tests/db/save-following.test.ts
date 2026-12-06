// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). In the seed, Jess's
// Instagram list is complete (she follows Priya and Omar) and Lena's X list is partial (Sam).
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { postgresNetworkReader } from "@/lib/network/reader"
import { FOLLOW_PLATFORMS, MAX_FOLLOWING, saveFollowingList } from "@/lib/network/save-import"
import { blockedOnLock } from "./locks.ts"

const sql = db()
after(() => sql.end())


const person = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const user = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const AVERY = 1, PRIYA = 2, SAM = 3, LENA = 4, OMAR = 8, JESS = 9

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(
    sql.begin(async (tx) => {
      await body(tx)
      throw rollback
    }),
    (e) => {
      if (e !== rollback) throw e
      return true
    },
  )
}

const followsOf = async (tx: postgres.TransactionSql, owner: string, platform: string) =>
  (await tx<{ followed_id: string }[]>`
    select followed_id from follows where follower_id = ${owner} and platform = ${platform} order by followed_id`).map((r) => r.followed_id)
const scrapeOf = async (tx: postgres.TransactionSql, owner: string, platform: string) =>
  (await tx<{ complete: boolean; row_count: number }[]>`
    select complete, row_count from following_scrapes where person_id = ${owner} and platform = ${platform}`)[0]

describe("saveFollowingList", () => {
  test("known accounts match by handle, new ones become people, and the owner is never their own follow", async () => {
    await inRollback(async (tx) => {
      const summary = await saveFollowingList(tx, {
        owner_id: person(JESS),
        platform: "instagram",
        accounts: [
          { handle: "Priya_Shah_Demo", name: "Someone else's label" },
          { handle: "priya_shah_demo", name: null },
          { handle: "omar_diallo_demo", name: null },
          { handle: "glow_new_demo", name: "Glow Studio" },
          { handle: "jess_moreau_demo", name: null },
        ],
        complete: true,
      })
      assert.deepEqual(summary, { people_created: 1, follows: 3, follows_removed: 0 })
      const [glow] = await tx<{ person_id: string; name: string }[]>`
        select h.person_id, p.name from handles h join people p on p.id = h.person_id
        where h.platform = 'instagram' and h.handle = 'glow_new_demo'`
      assert.equal(glow.name, "Glow Studio")
      assert.deepEqual(await followsOf(tx, person(JESS), "instagram"), [person(PRIYA), person(OMAR), glow.person_id].sort())
      const [priya] = await tx<{ name: string }[]>`select name from people where id = ${person(PRIYA)}`
      assert.equal(priya.name, "Priya Shah", "a known name is kept")
      assert.deepEqual(await scrapeOf(tx, person(JESS), "instagram"), { complete: true, row_count: 3 })
    })
  })

  test("a complete list drops follows that are gone, and paths_to stops offering them", async () => {
    await inRollback(async (tx) => {
      const before = await postgresNetworkReader(tx).pathsTo(user(AVERY), person(JESS))
      assert.ok(before.some((r) => r.friend_id === person(OMAR)), "Jess follows Omar in the seed")

      const summary = await saveFollowingList(tx, {
        owner_id: person(JESS), platform: "instagram", accounts: [{ handle: "priya_shah_demo", name: null }], complete: true,
      })
      assert.equal(summary.follows_removed, 1)
      assert.deepEqual(await followsOf(tx, person(JESS), "instagram"), [person(PRIYA)])
      const after = await postgresNetworkReader(tx).pathsTo(user(AVERY), person(JESS))
      assert.ok(!after.some((r) => r.friend_id === person(OMAR)), "no tie left between Jess and Omar")
    })
  })

  test("an empty complete list means the owner follows no one there", async () => {
    await inRollback(async (tx) => {
      const summary = await saveFollowingList(tx, { owner_id: person(JESS), platform: "instagram", accounts: [], complete: true })
      assert.deepEqual(summary, { people_created: 0, follows: 0, follows_removed: 2 })
      assert.deepEqual(await scrapeOf(tx, person(JESS), "instagram"), { complete: true, row_count: 0 })
    })
  })

  test("a partial list only adds, and marks the list incomplete", async () => {
    await inRollback(async (tx) => {
      const summary = await saveFollowingList(tx, {
        owner_id: person(JESS), platform: "instagram", accounts: [{ handle: "glow_new_demo", name: null }], complete: false,
      })
      assert.equal(summary.follows_removed, 0)
      assert.equal((await followsOf(tx, person(JESS), "instagram")).length, 3)
      assert.deepEqual(await scrapeOf(tx, person(JESS), "instagram"), { complete: false, row_count: 1 })
      const rows = await postgresNetworkReader(tx).pathsTo(user(AVERY), person(JESS))
      assert.equal(rows.find((r) => r.friend_id === "10000000-0000-4000-8000-000000000005")?.target_follows_friend, null,
        "with Jess's list incomplete, 'Jess doesn't follow Noor' is unknown again")
    })
  })

  test("a complete list on one platform leaves the owner's follows on another", async () => {
    await inRollback(async (tx) => {
      await saveFollowingList(tx, { owner_id: person(LENA), platform: "instagram", accounts: [], complete: true })
      assert.deepEqual(await followsOf(tx, person(LENA), "x"), [person(SAM)])
    })
  })

  test("a leading @ is dropped, blank names count as none, and an existing person's missing name is filled", async () => {
    await inRollback(async (tx) => {
      await tx`update people set name = null where id = ${person(OMAR)}`
      const summary = await saveFollowingList(tx, {
        owner_id: person(JESS), platform: "instagram", complete: true,
        accounts: [
          { handle: "@Priya_Shah_Demo", name: null },
          { handle: "omar_diallo_demo", name: "  " },
          { handle: "omar_diallo_demo", name: "Omar D." },
          { handle: "glow_new_demo", name: "" },
        ],
      })
      assert.deepEqual(summary, { people_created: 1, follows: 3, follows_removed: 0 })
      const names = await tx<{ id: string; name: string | null }[]>`
        select p.id, p.name from people p join handles h on h.person_id = p.id
        where h.platform = 'instagram' and h.handle in ('omar_diallo_demo', 'glow_new_demo') order by h.handle`
      assert.deepEqual(names.map((r) => r.name), [null, "Omar D."], "a blank name is not saved")
    })
  })

  test("two handles of one person on the platform make one follow", async () => {
    await inRollback(async (tx) => {
      await tx`insert into handles (platform, handle, person_id) values ('instagram', 'priya_alt_demo', ${person(PRIYA)})`
      const summary = await saveFollowingList(tx, {
        owner_id: person(JESS), platform: "instagram", complete: true,
        accounts: [{ handle: "priya_shah_demo", name: null }, { handle: "priya_alt_demo", name: null }],
      })
      assert.deepEqual(summary, { people_created: 0, follows: 1, follows_removed: 1 })
    })
  })

  test("saving the same complete list again changes nothing", async () => {
    await inRollback(async (tx) => {
      const list = {
        owner_id: person(JESS), platform: "instagram", complete: true,
        accounts: [{ handle: "priya_shah_demo", name: null }, { handle: "omar_diallo_demo", name: null }],
      }
      assert.deepEqual(await saveFollowingList(tx, list), { people_created: 0, follows: 2, follows_removed: 0 })
      assert.deepEqual(await saveFollowingList(tx, list), { people_created: 0, follows: 2, follows_removed: 0 })
    })
  })

  test("a complete list after a partial one turns 'unknown' into 'doesn't follow'", async () => {
    await inRollback(async (tx) => {
      const noor = "10000000-0000-4000-8000-000000000005"
      const jess = { owner_id: person(JESS), platform: "instagram", accounts: [{ handle: "priya_shah_demo", name: null }, { handle: "omar_diallo_demo", name: null }] }
      await saveFollowingList(tx, { ...jess, complete: false })
      const followsNoor = async () =>
        (await postgresNetworkReader(tx).pathsTo(user(AVERY), person(JESS))).find((r) => r.friend_id === noor)?.target_follows_friend
      assert.equal(await followsNoor(), null)
      await saveFollowingList(tx, { ...jess, complete: true })
      assert.deepEqual(await scrapeOf(tx, person(JESS), "instagram"), { complete: true, row_count: 2 })
      assert.equal(await followsNoor(), false)
    })
  })

  test("refuses an unknown owner, a platform with no follows, a blank handle and an oversized list, writing nothing", async () => {
    await inRollback(async (tx) => {
      const people = (await tx<{ n: number }[]>`select count(*)::int as n from people`)[0].n
      const base = { owner_id: person(JESS), platform: "instagram", accounts: [{ handle: "glow_new_demo", name: null }], complete: true }
      await assert.rejects(saveFollowingList(tx, { ...base, owner_id: "99999999-0000-4000-8000-000000000000" }), /owner_id is not a known person/)
      await assert.rejects(saveFollowingList(tx, { ...base, owner_id: "jess" }), /owner_id must be a uuid/)
      await assert.rejects(saveFollowingList(tx, { ...base, platform: "facebook" }), /platform facebook has no follows/)
      await assert.rejects(saveFollowingList(tx, { ...base, accounts: [{ handle: " ", name: null }] }), /accounts\[0\]\.handle/)
      const many = Array.from({ length: MAX_FOLLOWING + 1 }, (_, i) => ({ handle: `a${i}`, name: null }))
      await assert.rejects(saveFollowingList(tx, { ...base, accounts: many }), /more than 10000/)
      assert.equal((await tx<{ n: number }[]>`select count(*)::int as n from people`)[0].n, people)
      assert.deepEqual(await followsOf(tx, person(JESS), "instagram"), [person(PRIYA), person(OMAR)].sort())
    })
  })

  test("waits for another writer creating people, then uses the person it created", async () => {
    const raced = "a0000000-0000-4000-8000-000000000401"
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const holding = new Promise<void>((r) => (locked = r))
    let holder: Promise<unknown> = Promise.resolve()
    try {
      // Another save holds the lock and is about to add @race_new_demo.
      holder = sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext('stanos:save_import'))`
        locked()
        await gate
        await tx`insert into people (id, name) values (${raced}, 'Race')`
        await tx`insert into handles (platform, handle, person_id) values ('instagram', 'race_new_demo', ${raced})`
      })
      await holding
      const saving = saveFollowingList(sql, {
        owner_id: person(JESS), platform: "instagram", accounts: [{ handle: "race_new_demo", name: null }], complete: false,
      })
      await blockedOnLock(sql)
      release()
      await holder
      const summary = await saving
      assert.equal(summary.people_created, 0)
      const jess = await sql<{ followed_id: string }[]>`
        select followed_id from follows where follower_id = ${person(JESS)} and followed_id = ${raced}`
      assert.equal(jess.length, 1)
    } finally {
      release()
      await holder.catch(() => {})
      await sql`delete from people where id = ${raced}`
      await sql`delete from people p where exists (select 1 from handles h where h.person_id = p.id and h.handle = 'race_new_demo')`
      await sql`update following_scrapes set complete = true, row_count = 2 where person_id = ${person(JESS)} and platform = 'instagram'`
    }
  })
})

describe("the following-list platforms", () => {
  test("match the schema's check on follows", async () => {
    const [row] = await sql<{ def: string }[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'follows_platform_check'`
    assert.deepEqual([...row.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort(), [...FOLLOW_PLATFORMS].sort())
  })
})
