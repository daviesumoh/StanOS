// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). Each test rolls back.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { planDiskMigration, saveDiskMigration, type DiskNetwork } from "@/lib/network/disk-import"

const sql = db()
after(() => sql.end())

const seedPerson = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const id = (n: number) => `d0000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const PRIYA = 2, SAM = 3, JESS = 9
const AVA_USER = id(1), AVA = id(2), GUEST = id(10), PRIYA_ON_DISK = id(11), NEW_FRIEND = id(12)
const at = "2026-12-01T00:00:00.000Z"

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>, options = "read write") {
  await assert.rejects(
    sql.begin(options, async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('stanos:save_import'))`
      await body(tx)
      throw rollback
    }),
    (e) => {
      if (e !== rollback) throw e
      return true
    },
  )
}

const person = (pid: string, name: string) => ({ id: pid, name, bio: null, city: "Toronto", followers: null, org: null, role: null, refreshed_at: at })

// Ava signed up on the live server; she follows Priya (already in the database under another id)
// and a new friend; Priya's disk id follows a guest nobody else knows.
const disk: DiskNetwork = {
  people: [person(AVA, "Ava"), person(PRIYA_ON_DISK, "Priya"), person(NEW_FRIEND, "Rae"), person(GUEST, "Guest")],
  handles: [
    { platform: "instagram", handle: "ava_disk_demo", person_id: AVA, url: null },
    { platform: "instagram", handle: "priya_shah_demo", person_id: PRIYA_ON_DISK, url: null },
    { platform: "instagram", handle: "rae_disk_demo", person_id: NEW_FRIEND, url: null },
    { platform: "instagram", handle: "guest_disk_demo", person_id: GUEST, url: null },
    { platform: "phone", handle: "+14165550411", person_id: NEW_FRIEND, url: null },
  ],
  follows: [
    { follower_id: PRIYA_ON_DISK, followed_id: GUEST, platform: "instagram", seen_at: at },
    { follower_id: PRIYA_ON_DISK, followed_id: NEW_FRIEND, platform: "instagram", seen_at: at },
  ],
  users: [{ id: AVA_USER, person_id: AVA, phone: "+14165550410", name: "Ava" }],
  connections: [PRIYA_ON_DISK, NEW_FRIEND].map((pid) => ({
    user_id: AVA_USER, person_id: pid, i_follow: true, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0,
    phone: pid === NEW_FRIEND ? "+14165550411" : null, sources: ["ig_scrape"], met_count: 0, last_met_at: null, email_count: 0, last_email_at: null,
  })),
}

describe("saveDiskMigration", () => {
  test("a user from disk is created with their ties, matched to people the database already knows", async () => {
    await inRollback(async (tx) => {
      const summary = await saveDiskMigration(tx, planDiskMigration(disk))
      assert.equal(summary.users, 1)
      const ties = await tx<{ person_id: string }[]>`select person_id from connections where user_id = ${AVA_USER}`
      assert.deepEqual(ties.map((t) => t.person_id).sort(), [seedPerson(PRIYA), NEW_FRIEND].sort(), "Priya keeps her database id")
    })
  })

  test("a list whose owner was matched to another id is saved under the database's id, as a partial list", async () => {
    await inRollback(async (tx) => {
      const summary = await saveDiskMigration(tx, planDiskMigration(disk))
      assert.deepEqual([summary.lists_saved, summary.lists_without_owner], [1, 0])
      const followed = await tx<{ handle: string }[]>`
        select h.handle from follows f join handles h on h.person_id = f.followed_id and h.platform = 'instagram'
        where f.follower_id = ${seedPerson(PRIYA)} and h.handle in ('guest_disk_demo', 'rae_disk_demo')`
      assert.deepEqual(followed.map((r) => r.handle).sort(), ["guest_disk_demo", "rae_disk_demo"])
      const [scrape] = await tx<{ complete: boolean }[]>`
        select complete from following_scrapes where person_id = ${seedPerson(PRIYA)} and platform = 'instagram'`
      assert.equal(scrape.complete, false)
      const [kept] = await tx<{ n: number }[]>`
        select count(*)::int as n from follows where follower_id = ${seedPerson(PRIYA)} and followed_id = ${seedPerson(JESS)}`
      assert.equal(kept.n, 1, "a partial list removes none of Priya's existing follows")
    })
  })

  test("a phone from someone's contacts stays on that user's connection and never becomes a shared handle", async () => {
    await inRollback(async (tx) => {
      await saveDiskMigration(tx, planDiskMigration(disk))
      const [shared] = await tx<{ n: number }[]>`select count(*)::int as n from handles where handle = '+14165550411'`
      assert.equal(shared.n, 0)
      const [tie] = await tx<{ phone: string }[]>`select phone from connections where user_id = ${AVA_USER} and person_id = ${NEW_FRIEND}`
      assert.equal(tie.phone, "+14165550411")
    })
  })

  test("running the migration twice creates nothing the second time", async () => {
    await inRollback(async (tx) => {
      await saveDiskMigration(tx, planDiskMigration(disk))
      const count = async () => (await tx<{ n: string }[]>`
        select (select count(*) from people) + (select count(*) from handles) + (select count(*) from connections)
             + (select count(*) from follows) + (select count(*) from users) as n`)[0].n
      const before = await count()
      const again = await saveDiskMigration(tx, planDiskMigration(disk))
      assert.equal(await count(), before)
      assert.equal(again.imports[0].user_created, false)
      assert.equal(again.people_created_by_lists, 0)
    }, "isolation level repeatable read") // whole-table counts: one snapshot, so other test files' commits don't count
  })

  test("a list whose owner is in no import and not in the database is counted and skipped", async () => {
    await inRollback(async (tx) => {
      const summary = await saveDiskMigration(tx, planDiskMigration({
        ...disk,
        follows: [{ follower_id: id(99), followed_id: GUEST, platform: "instagram", seen_at: at }],
      }))
      assert.deepEqual([summary.lists_saved, summary.lists_without_owner], [0, 1])
    })
  })

  test("a user the database refuses stops the whole migration, so nothing is half-copied", async () => {
    await assert.rejects(
      sql.begin(async (tx) => {
        await saveDiskMigration(tx, planDiskMigration({
          ...disk,
          // Avery's handle on a new number: saveImport refuses a second user for one person.
          handles: [...disk.handles, { platform: "instagram", handle: "avery_lin_demo", person_id: AVA, url: null }],
        }))
      }),
      /already a StanOS user with another phone/,
    )
    // Counts only this migration's rows: other test files commit people while this one runs.
    const [left] = await sql<{ users: number; people: number; handles: number }[]>`
      select (select count(*)::int from users where phone = '+14165550410') as users,
             (select count(*)::int from people where id in (${AVA}, ${NEW_FRIEND}, ${GUEST})) as people,
             (select count(*)::int from handles where handle in ('ava_disk_demo', 'rae_disk_demo', 'guest_disk_demo')) as handles`
    assert.deepEqual(left, { users: 0, people: 0, handles: 0 })
  })

  test("a list's owner is found by a handle written with capitals or an @, as the database stores it lowercased", async () => {
    await inRollback(async (tx) => {
      const summary = await saveDiskMigration(tx, planDiskMigration({
        ...disk,
        handles: disk.handles.map((h) => (h.person_id === PRIYA_ON_DISK ? { ...h, handle: "@Priya_Shah_Demo" } : h)),
      }))
      assert.deepEqual([summary.lists_saved, summary.lists_without_owner], [1, 0])
      const [scrape] = await tx<{ n: number }[]>`
        select count(*)::int as n from following_scrapes where person_id = ${seedPerson(PRIYA)} and platform = 'instagram' and not complete`
      assert.equal(scrape.n, 1)
    })
  })

  test("a list's owner already in the database by id is found even with no handle on that platform", async () => {
    await inRollback(async (tx) => {
      const summary = await saveDiskMigration(tx, planDiskMigration({
        ...disk,
        follows: [{ follower_id: seedPerson(SAM), followed_id: GUEST, platform: "instagram", seen_at: at }],
      }))
      assert.deepEqual([summary.lists_saved, summary.lists_without_owner], [1, 0])
    })
  })

  test("a tie's topics and label reach the database", async () => {
    await inRollback(async (tx) => {
      await saveDiskMigration(tx, planDiskMigration({
        ...disk,
        connections: disk.connections.map((c) => (c.person_id === NEW_FRIEND ? { ...c, sources: ["imessage"], topics: ["hockey"], label: "teammate" } : c)),
      }))
      const [tie] = await tx<{ topics: string[]; label: string }[]>`
        select topics, label from connections where user_id = ${AVA_USER} and person_id = ${NEW_FRIEND}`
      assert.deepEqual(tie, { topics: ["hockey"], label: "teammate" })
    })
  })

  test("a store user with the same phone as a network user under another id becomes one user holding both's ties", async () => {
    const STORE_AVA = id(20)
    await inRollback(async (tx) => {
      await saveDiskMigration(tx, planDiskMigration({
        ...disk,
        users: [...disk.users, { id: STORE_AVA, person_id: AVA, phone: "+14165550410", name: "Ava" }],
        connections: [...disk.connections.filter((c) => c.person_id !== NEW_FRIEND), { ...disk.connections[1], user_id: STORE_AVA }],
      }))
      const users = await tx<{ id: string }[]>`select id from users where phone = '+14165550410'`
      assert.deepEqual(users.map((u) => u.id), [AVA_USER])
      const ties = await tx<{ person_id: string }[]>`select person_id from connections where user_id = ${AVA_USER}`
      assert.deepEqual(ties.map((t) => t.person_id).sort(), [seedPerson(PRIYA), NEW_FRIEND].sort())
    })
  })

  test("the id map has every disk id saved under another id: people matched by handle, people a list created, and users matched by phone", async () => {
    const STORE_AVA = id(20)
    await inRollback(async (tx) => {
      const summary = await saveDiskMigration(tx, planDiskMigration({
        ...disk,
        users: [...disk.users, { id: STORE_AVA, person_id: AVA, phone: "+14165550410", name: "Ava" }],
      }))
      const [guest] = await tx<{ person_id: string }[]>`select person_id from handles where platform = 'instagram' and handle = 'guest_disk_demo'`
      assert.notEqual(guest.person_id, GUEST, "the list created the guest under a new id")
      assert.deepEqual(summary.id_map, {
        people: { [PRIYA_ON_DISK]: seedPerson(PRIYA), [GUEST]: guest.person_id },
        users: { [STORE_AVA]: AVA_USER },
      })
    })
  })

  test("with nothing matched elsewhere the id map is empty", async () => {
    await inRollback(async (tx) => {
      const summary = await saveDiskMigration(tx, planDiskMigration({ ...disk, follows: [], connections: disk.connections.filter((c) => c.person_id === NEW_FRIEND) }))
      assert.deepEqual(summary.id_map, { people: {}, users: {} })
    })
  })

  test("a user who signed up on X is copied with their ties", async () => {
    await inRollback(async (tx) => {
      await saveDiskMigration(tx, planDiskMigration({ ...disk, users: [{ ...disk.users[0], phone: "x:5550410" }] }))
      const [user] = await tx<{ phone: string | null; x_user_id: string }[]>`select phone, x_user_id from users where id = ${AVA_USER}`
      assert.deepEqual(user, { phone: null, x_user_id: "5550410" })
      assert.equal((await tx`select 1 from connections where user_id = ${AVA_USER}`).length, 2)
    })
  })
})
