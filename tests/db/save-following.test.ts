// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). In the seed, Jess's
// Instagram list is complete (she follows Priya and Omar) and Lena's X list is partial (Sam).
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { postgresNetworkReader } from "@/lib/network/reader"
import { FOLLOW_EDGE_PLATFORMS, FOLLOW_PLATFORMS, MAX_FOLLOWING, saveFollowingList } from "@/lib/network/save-import"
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
      // Setup writes can touch rows another test file is saving; taking the save lock first, as a
      // real save does, keeps the parallel files from deadlocking.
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

describe("saveFollowingList and the owner's connections", () => {
  // Avery is a user. On Instagram she follows Priya, Sam, Noor and Omar; Priya, Sam, Theo and Omar
  // follow her. Her connections hold Mia (person 7) only as a phone contact.
  const MIA = 7, NOOR = 5, THEO = 6
  const avery = { owner_id: person(AVERY), platform: "instagram" }
  const all = ["priya_shah_demo", "sam_okafor_demo", "noor_haddad_demo", "omar_diallo_demo"]
  const list = (handles: string[], complete = true) => ({ ...avery, complete, accounts: handles.map((handle) => ({ handle, name: null })) })
  type Row = { person_id: string; i_follow: boolean; follows_me: boolean; phone: string | null; sources: string[] }
  const connectionsOf = async (tx: postgres.TransactionSql, owner = user(AVERY)) =>
    new Map((await tx<Row[]>`
      select person_id, i_follow, follows_me, phone, sources from connections where user_id = ${owner}`).map((r) => [r.person_id, r]))

  test("each account the user follows becomes a connection; an existing one keeps its phone and gains the source", async () => {
    await inRollback(async (tx) => {
      await tx`insert into handles (platform, handle, person_id) values ('instagram', 'mia_demo', ${person(MIA)})`
      await saveFollowingList(tx, list([...all, "mia_demo", "glow_new_demo"]))
      const rows = await connectionsOf(tx)
      const [glow] = await tx<{ person_id: string }[]>`select person_id from handles where handle = 'glow_new_demo'`
      assert.deepEqual(rows.get(glow.person_id), { person_id: glow.person_id, i_follow: true, follows_me: false, phone: null, sources: ["ig_scrape"] })
      assert.deepEqual(rows.get(person(MIA)), { person_id: person(MIA), i_follow: true, follows_me: false, phone: "+14165550107", sources: ["contacts", "ig_scrape"] })
      assert.deepEqual([...rows.get(person(PRIYA))!.sources].sort(), ["ig_export", "ig_scrape"], "a source isn't added twice")
    })
  })

  test("a target's list writes follows but no connections: only users have them", async () => {
    await inRollback(async (tx) => {
      const before = (await tx<{ n: number }[]>`select count(*)::int as n from connections`)[0].n
      await saveFollowingList(tx, { owner_id: person(JESS), platform: "instagram", complete: true, accounts: [{ handle: "glow_new_demo", name: null }] })
      assert.equal((await tx<{ n: number }[]>`select count(*)::int as n from connections`)[0].n, before)
    })
  })

  test("saving the same list again leaves the connections as they were", async () => {
    await inRollback(async (tx) => {
      await saveFollowingList(tx, list(all))
      const first = await connectionsOf(tx)
      await saveFollowingList(tx, list(all))
      assert.deepEqual(await connectionsOf(tx), first)
    })
  })

  test("an unfollow with no other tie removes the connection", async () => {
    await inRollback(async (tx) => {
      await saveFollowingList(tx, list(all.filter((h) => h !== "noor_haddad_demo")))
      assert.equal((await connectionsOf(tx)).has(person(NOOR)), false)
    })
  })

  test("an unfollow keeps the connection while they still follow the user, or come from another source", async () => {
    await inRollback(async (tx) => {
      await saveFollowingList(tx, list(["omar_diallo_demo", "noor_haddad_demo"]))
      const rows = await connectionsOf(tx)
      assert.deepEqual(rows.get(person(SAM)), { person_id: person(SAM), i_follow: false, follows_me: true, phone: null, sources: ["ig_scrape"] },
        "Sam still follows Avery on Instagram")
      assert.deepEqual([...rows.get(person(PRIYA))!.sources].sort(), ["ig_export", "ig_scrape"], "Priya still follows Avery")
      assert.equal(rows.get(person(PRIYA))?.i_follow, false)
      assert.deepEqual(rows.get(person(THEO)), { person_id: person(THEO), i_follow: false, follows_me: true, phone: null, sources: ["ig_scrape"] },
        "a follower Avery never followed is untouched")
    })
  })

  test("an unfollow on Instagram keeps i_follow while the user still follows them on X", async () => {
    await inRollback(async (tx) => {
      await tx`insert into follows (follower_id, followed_id, platform) values (${person(AVERY)}, ${person(NOOR)}, 'x')`
      await tx`update connections set sources = '{ig_scrape,x_scrape}' where user_id = ${user(AVERY)} and person_id = ${person(NOOR)}`
      await saveFollowingList(tx, list(all.filter((h) => h !== "noor_haddad_demo")))
      const noor = (await connectionsOf(tx)).get(person(NOOR))
      assert.equal(noor?.i_follow, true)
      assert.deepEqual(noor?.sources, ["x_scrape"])
    })
  })

  test("an unfollow on Instagram keeps the connection while the user still follows them on LinkedIn, which adds no source", async () => {
    await inRollback(async (tx) => {
      await tx`insert into handles (platform, handle, person_id) values ('linkedin', 'noor-haddad-demo', ${person(NOOR)})`
      await saveFollowingList(tx, { owner_id: person(AVERY), platform: "linkedin", complete: true, accounts: [{ handle: "noor-haddad-demo", name: null }] })
      await saveFollowingList(tx, list(all.filter((h) => h !== "noor_haddad_demo")))
      const noor = (await connectionsOf(tx)).get(person(NOOR))
      assert.equal(noor?.i_follow, true, "Avery still follows Noor on LinkedIn")
    })
  })

  // Jess is not in Avery's connections. Her complete Instagram list in the seed is Priya and Omar.
  const jessAddsAvery = (tx: postgres.TransactionSql) => saveFollowingList(tx, {
    owner_id: person(JESS), platform: "instagram", complete: true,
    accounts: ["priya_shah_demo", "omar_diallo_demo", "avery_lin_demo"].map((handle) => ({ handle, name: null })),
  })

  test("a new connection to someone whose list already has the user starts as a mutual follow", async () => {
    await inRollback(async (tx) => {
      await jessAddsAvery(tx)
      await saveFollowingList(tx, list([...all, "jess_moreau_demo"]))
      const jess = (await connectionsOf(tx)).get(person(JESS))
      assert.deepEqual([jess?.i_follow, jess?.follows_me], [true, true])
    })
  })

  test("a list that adds the user marks the user's existing connection to its owner as following them", async () => {
    await inRollback(async (tx) => {
      await saveFollowingList(tx, list([...all, "jess_moreau_demo"]))
      await jessAddsAvery(tx)
      assert.equal((await connectionsOf(tx)).get(person(JESS))?.follows_me, true)
    })
  })

  test("an unfollowed phone contact stays a contact", async () => {
    await inRollback(async (tx) => {
      await tx`insert into handles (platform, handle, person_id) values ('instagram', 'mia_demo', ${person(MIA)})`
      await saveFollowingList(tx, list([...all, "mia_demo"]))
      await saveFollowingList(tx, list(all))
      assert.deepEqual((await connectionsOf(tx)).get(person(MIA)), { person_id: person(MIA), i_follow: false, follows_me: false, phone: "+14165550107", sources: ["contacts"] })
    })
  })

  test("a partial list only adds connections", async () => {
    await inRollback(async (tx) => {
      const before = await connectionsOf(tx)
      await saveFollowingList(tx, list(["glow_new_demo"], false))
      const after = await connectionsOf(tx)
      for (const [id, row] of before) assert.deepEqual(after.get(id), row)
      assert.equal(after.size, before.size + 1)
    })
  })
})

describe("the follow platforms", () => {
  const allowed = async (constraint: string) => {
    const [row] = await sql<{ def: string }[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conname = ${constraint}`
    return [...row.def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]).sort()
  }
  test("the following-list platforms match the schema's check on following_scrapes", async () => {
    assert.deepEqual(await allowed("following_scrapes_platform_check"), [...FOLLOW_PLATFORMS].sort())
  })
  test("the follow platforms match the schema's check on follows", async () => {
    assert.deepEqual(await allowed("follows_platform_check"), [...FOLLOW_EDGE_PLATFORMS].sort())
  })
})
