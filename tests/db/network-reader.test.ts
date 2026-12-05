// Runs against a database loaded with supabase/seed.sql (DATABASE_URL).
// Ids and expected ties come from the seed's fictional network.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import postgres from "postgres"
import { db } from "@/lib/db/client"
import { postgresNetworkReader } from "@/lib/network/reader"
import { findPaths, type ProposedIntro } from "@/lib/ranking/find-paths.ts"

const person = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const user = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const AVERY = 1, PRIYA = 2, SAM = 3, LENA = 4, NOOR = 5, THEO = 6, MIA = 7, OMAR = 8, JESS = 9, KAI = 10
const UNKNOWN = "99999999-0000-4000-8000-000000000000"

const sql = db()
const reader = postgresNetworkReader(sql)
after(() => sql.end())

// The seed's timestamps are relative to when it ran, so expected times are read
// from the seeded rows, not from the clock.
const iso = (d: Date | null) => d?.toISOString() ?? null

describe("personOf", () => {
  test("maps a user to their person", async () => {
    assert.equal(await reader.personOf(user(AVERY)), person(AVERY))
  })
  test("returns null for an unknown user", async () => {
    assert.equal(await reader.personOf(UNKNOWN), null)
  })
})

describe("pathsTo", () => {
  test("Jess: mutual, friend-follows-target with a complete target list, and an unknown direction", async () => {
    const rows = await reader.pathsTo(user(AVERY), person(JESS))
    const byFriend = new Map(rows.map((r) => [r.friend_id, r]))
    assert.equal(rows.length, 3)

    const priya = byFriend.get(person(PRIYA))
    assert.ok(priya)
    assert.equal(priya.target_follows_friend, true)
    assert.equal(priya.friend_follows_target, true)
    assert.equal(priya.dm_count, 40)
    const [dm] = await sql<{ last_dm_at: Date }[]>`
      select last_dm_at from connections where user_id = ${user(AVERY)} and person_id = ${person(PRIYA)}`
    assert.equal(priya.last_dm_at, iso(dm.last_dm_at), "the user's last DM with Priya")

    assert.equal(byFriend.get(person(NOOR))?.target_follows_friend, false)
    assert.equal(byFriend.get(person(NOOR))?.friend_follows_target, true)
    assert.equal(byFriend.get(person(OMAR))?.target_follows_friend, true)
    assert.equal(byFriend.get(person(OMAR))?.friend_follows_target, null)
  })

  test("meetings, emails and a contacts entry come through, and ranking uses them", async () => {
    const rollback = new Error("rollback")
    await assert.rejects(
      sql.begin(async (tx) => {
        const txReader = postgresNetworkReader(tx as unknown as postgres.Sql)
        const [noor] = await tx<{ last_met_at: Date; last_email_at: Date }[]>`
          update connections
             set met_count = 2, last_met_at = now() - interval '3 days',
                 email_count = 5, last_email_at = now() - interval '200 days',
                 sources = '{ig_scrape,contacts}'
           where user_id = ${user(AVERY)} and person_id = ${person(NOOR)}
          returning last_met_at, last_email_at`
        const rows = await txReader.pathsTo(user(AVERY), person(JESS))
        const row = rows.find((r) => r.friend_id === person(NOOR))
        assert.ok(row)
        assert.equal(row.met_count, 2)
        assert.equal(row.last_met_at, iso(noor.last_met_at))
        assert.equal(row.email_count, 5)
        assert.equal(row.last_email_at, iso(noor.last_email_at))
        assert.equal(row.in_contacts, true)
        assert.equal(rows.find((r) => r.friend_id === person(PRIYA))?.in_contacts, false)

        const result = await findPaths(
          { user_id: user(AVERY), request_id: "30000000-0000-4000-8000-000000000001", target_ids: [person(JESS)] },
          txReader,
          { insertProposed: async () => {} },
        )
        const path = result.paths.find((p) => p.friend_id === person(NOOR))
        // A meeting in the last 180 days scores like a recent DM; the email is too old to count.
        assert.equal(path?.breakdown.user_friend, 3)
        assert.match(path?.reason ?? "", /you met Noor/)
        throw rollback
      }),
      rollback,
    )
  })

  test("a target nobody the user knows is tied to has no paths", async () => {
    assert.deepEqual(await reader.pathsTo(user(AVERY), person(MIA)), [])
  })

  test("an unknown user has no paths", async () => {
    assert.deepEqual(await reader.pathsTo(UNKNOWN, person(JESS)), [])
  })

  test("a malformed id is rejected, not treated as no paths", async () => {
    await assert.rejects(reader.pathsTo("not-a-uuid", person(JESS)), { code: "22P02" })
  })
})

describe("connectedBefore", () => {
  test("true only for an intro between them that connected", async () => {
    assert.equal(await reader.connectedBefore(person(THEO), person(KAI)), true)
    assert.equal(await reader.connectedBefore(person(SAM), person(KAI)), false, "declined")
    assert.equal(await reader.connectedBefore(person(MIA), person(KAI)), false, "expired")
    assert.equal(await reader.connectedBefore(person(KAI), person(THEO)), false, "direction matters")
  })
})

describe("history", () => {
  test("Priya: one open ask as friend, one yes as friend; answers as a target don't count", async () => {
    const h = await reader.history(person(PRIYA))
    assert.equal(h.open_asks, 1)
    assert.equal(h.yes_count, 1)
    assert.equal(h.answered_count, 1)
    // Priya's latest ask is as Jess's friend (intro 3, an hour before the seed ran),
    // not the older ask in intro 10 or her ask as target in intro 11.
    const [latest] = await sql<{ friend_asked_at: Date }[]>`
      select friend_asked_at from intros where id = '40000000-0000-4000-8000-000000000003'`
    assert.equal(h.last_asked_at, iso(latest.friend_asked_at))
  })

  test("Lena: an open ask as target counts", async () => {
    const h = await reader.history(person(LENA))
    assert.equal(h.open_asks, 1)
    assert.equal(h.answered_count, 0)
  })

  test("Kai: a target never asked has an empty history", async () => {
    assert.deepEqual(await reader.history(person(KAI)), {
      open_asks: 0,
      last_asked_at: null,
      yes_count: 0,
      answered_count: 0,
    })
  })
})

describe("isUser and name", () => {
  test("isUser", async () => {
    assert.equal(await reader.isUser(person(LENA)), true)
    assert.equal(await reader.isUser(person(JESS)), false)
  })

  test("name falls back to the most-followed handle, then to Someone", async () => {
    assert.equal(await reader.name(person(AVERY)), "Avery Lin")
    assert.equal(await reader.name(UNKNOWN), "Someone")

    const rollback = new Error("rollback")
    await assert.rejects(
      sql.begin(async (tx) => {
        const txReader = postgresNetworkReader(tx as unknown as postgres.Sql)
        await tx`insert into people (id, name) values (${UNKNOWN}, null)`
        assert.equal(await txReader.name(UNKNOWN), "Someone")
        await tx`insert into handles (platform, handle, person_id, followers) values
          ('instagram', 'small_demo', ${UNKNOWN}, 10), ('x', 'big_demo', ${UNKNOWN}, 900)`
        assert.equal(await txReader.name(UNKNOWN), "@big_demo")
        throw rollback
      }),
      rollback,
    )
  })

  test("a blank name falls back to the handle, and equal follower counts pick a fixed handle", async () => {
    const rollback = new Error("rollback")
    await assert.rejects(
      sql.begin(async (tx) => {
        const txReader = postgresNetworkReader(tx as unknown as postgres.Sql)
        await tx`insert into people (id, name) values (${UNKNOWN}, '   ')`
        // Same followers, and both unknown: ordered by platform, then handle.
        await tx`insert into handles (platform, handle, person_id, followers) values
          ('x', 'aaa_demo', ${UNKNOWN}, 500), ('instagram', 'zzz_demo', ${UNKNOWN}, 500),
          ('tiktok', 'no_count_demo', ${UNKNOWN}, null)`
        assert.equal(await txReader.name(UNKNOWN), "@zzz_demo")
        await tx`update handles set followers = null where person_id = ${UNKNOWN}`
        assert.equal(await txReader.name(UNKNOWN), "@zzz_demo")
        throw rollback
      }),
      rollback,
    )
  })
})

describe("findPaths over Postgres", () => {
  test("friends with an open ask score 0, so Noor ranks first for Jess", async () => {
    const written: ProposedIntro[] = []
    const result = await findPaths(
      { user_id: user(AVERY), request_id: "30000000-0000-4000-8000-000000000001", target_ids: [person(JESS)] },
      reader,
      { insertProposed: async (rows) => void written.push(...rows) },
    )
    assert.equal(result.paths[0]?.friend_id, person(NOOR))
    const score = (friend: number) => result.paths.find((p) => p.friend_id === person(friend))?.score
    assert.equal(score(PRIYA), 0)
    assert.equal(score(OMAR), 0)
    assert.equal(written.length, result.paths.length)
  })
})

describe("connection failure", () => {
  test("a query against an unreachable database rejects within the connect timeout", async () => {
    const dead = postgres("postgresql://postgres:postgres@127.0.0.1:1/postgres", { connect_timeout: 1, max: 1 })
    try {
      const started = Date.now()
      await assert.rejects(postgresNetworkReader(dead).isUser(person(LENA)))
      assert.ok(Date.now() - started < 5000)
    } finally {
      await dead.end({ timeout: 1 })
    }
  })
})
