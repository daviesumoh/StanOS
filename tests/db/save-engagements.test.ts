// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). Each test rolls back.
// Seed: Sam (@sam_okafor_demo, X id 800000003) and Lena (@lena_ortiz_demo, X id 800000004) on X;
// Sam has replied to Lena 4 times and Lena quoted Sam once; both carry one X affiliation.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import type { XEngagement, XProfile } from "@/lib/ingest/x-posts"
import { saveXActivity } from "@/lib/network/save-engagements"

const sql = db()
after(() => sql.end())

const SAM = "10000000-0000-4000-8000-000000000003", LENA = "10000000-0000-4000-8000-000000000004"
const SAM_X = "800000003", LENA_X = "800000004"
const NEW = "d1000000-0000-4000-8000-000000000001"

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(sql.begin(async (tx) => { await body(tx); throw rollback }), (e) => {
    if (e !== rollback) throw e
    return true
  })
}

const profile = (id: string, username: string, over: Partial<XProfile> = {}): XProfile =>
  ({ id, username, name: null, bio: null, followers: null, protected: false, affiliation: null, ...over })
const row = (to: string, kind: XEngagement["kind"], count: number, to_username: string | null = null): XEngagement =>
  ({ to_user_id: to, to_username, kind, count, first_at: "2026-11-01T00:00:00.000Z", last_at: "2026-11-20T00:00:00.000Z" })

describe("saveXActivity", () => {
  test("engagement between two known people is saved, and a refetch replaces the count instead of adding to it", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { profiles: [], engagements: [{ from_user_id: SAM_X, rows: [row(LENA_X, "reply", 2), row(LENA_X, "mention", 1)] }] })
      const got = await tx<{ kind: string; count: number }[]>`
        select kind, count from engagements where from_person_id = ${SAM} and to_person_id = ${LENA} order by kind`
      assert.deepEqual([...got], [{ kind: "mention", count: 1 }, { kind: "reply", count: 2 }], "the seed's 4 replies became the 2 the latest posts show")
    })
  })

  test("what an author's latest posts no longer show is removed; other authors' rows stay", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { profiles: [], engagements: [{ from_user_id: SAM_X, rows: [] }] })
      const left = await tx<{ from_person_id: string }[]>`select from_person_id from engagements where platform = 'x'`
      assert.deepEqual(left.map((r) => r.from_person_id), [LENA])
    })
  })

  test("accounts that aren't people here are counted, never created", async () => {
    await inRollback(async (tx) => {
      const [before] = await tx<{ n: number }[]>`select count(*)::int as n from people`
      const summary = await saveXActivity(tx, { profiles: [], engagements: [
        { from_user_id: SAM_X, rows: [row("777", "reply", 3, "stranger")] },
        { from_user_id: "778", rows: [row(LENA_X, "reply", 1)] },
      ] })
      assert.deepEqual([summary.engagements_unknown_target, summary.unknown_authors, summary.engagements_saved], [1, 1, 0])
      const [now] = await tx<{ n: number }[]>`select count(*)::int as n from people`
      assert.equal(now.n, before.n)
    })
  })

  test("a target saved before its X id was known is found by username", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, 'Rae')`
      await tx`insert into handles (platform, handle, person_id) values ('x', 'rae_new_demo', ${NEW})`
      await saveXActivity(tx, { profiles: [], engagements: [{ from_user_id: SAM_X, rows: [row("555", "quote", 1, "rae_new_demo")] }] })
      const [got] = await tx<{ count: number }[]>`select count from engagements where from_person_id = ${SAM} and to_person_id = ${NEW}`
      assert.equal(got?.count, 1)
    })
  })

  test("a profile fills the handle's X id and followers, and a bio only where the person has none", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, null)`
      await tx`insert into handles (platform, handle, person_id) values ('x', 'rae_new_demo', ${NEW})`
      const summary = await saveXActivity(tx, { profiles: [
        profile("555", "rae_new_demo", { name: "Rae", bio: "Ceramics", followers: 900 }),
        profile(SAM_X, "sam_okafor_demo", { bio: "Something else entirely", followers: 6000 }),
      ], engagements: [] })
      const [rae] = await tx<{ name: string; bio: string; platform_user_id: string; followers: number }[]>`
        select p.name, p.bio, h.platform_user_id, h.followers from people p join handles h on h.person_id = p.id where p.id = ${NEW}`
      assert.deepEqual(rae, { name: "Rae", bio: "Ceramics", platform_user_id: "555", followers: 900 })
      const [sam] = await tx<{ bio: string; followers: number }[]>`
        select p.bio, h.followers from people p join handles h on h.person_id = p.id and h.platform = 'x' where p.id = ${SAM}`
      assert.deepEqual(sam, { bio: "Founder, events", followers: 6000 })
      assert.deepEqual([summary.profiles_matched, summary.bios_added], [2, 1])
    })
  })

  test("a renamed account keeps its X id on the handle that already had it", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, 'Old name of Sam')`
      await tx`insert into handles (platform, handle, person_id) values ('x', 'sam_renamed', ${NEW})`
      // X says the account with Sam's id is now called sam_renamed: the id stays on Sam's row.
      const summary = await saveXActivity(tx, { profiles: [profile(SAM_X, "sam_renamed")], engagements: [] })
      const [h] = await tx<{ platform_user_id: string | null }[]>`select platform_user_id from handles where handle = 'sam_renamed'`
      assert.equal(h.platform_user_id, null)
      assert.equal(summary.ids_conflicting, 0, "matched by id first, so the new username's row was never given it")
    })
  })

  test("an affiliate badge replaces the person's earlier one, and a badge that's gone is removed", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { profiles: [
        profile(SAM_X, "sam_okafor_demo", { affiliation: { name: "Glow Studio", org_user_id: "555" } }),
        profile(LENA_X, "lena_ortiz_demo"),
      ], engagements: [] })
      const got = await tx<{ person_id: string; name: string; key: string }[]>`
        select person_id, name, key from affiliations where source = 'x_api' and user_id is null order by person_id`
      assert.deepEqual([...got], [{ person_id: SAM, name: "Glow Studio", key: "x:555" }])
    })
  })

  test("saving the same activity twice leaves the same rows", async () => {
    await inRollback(async (tx) => {
      const activity = {
        profiles: [profile(SAM_X, "sam_okafor_demo", { affiliation: { name: "Glow Studio", org_user_id: "555" } })],
        engagements: [{ from_user_id: SAM_X, rows: [row(LENA_X, "reply", 2)] }],
      }
      await saveXActivity(tx, activity)
      const snapshot = async () => tx`
        select (select json_agg(e order by kind) from (select from_person_id, to_person_id, kind, count from engagements) e) as e,
               (select json_agg(a order by key) from (select person_id, key, name from affiliations) a) as a`
      const first = await snapshot()
      await saveXActivity(tx, activity)
      assert.deepEqual(await snapshot(), first)
    })
  })

  test("bad input is refused before the database, naming the field", async () => {
    await assert.rejects(() => saveXActivity(sql, { profiles: [], engagements: [{ from_user_id: SAM_X, rows: [{ ...row(LENA_X, "reply", 1), kind: "like" as never }] }] }),
      /engagements\[0\]\.rows\[0\]\.kind/)
    await assert.rejects(() => saveXActivity(sql, { profiles: [profile("12", "Has_Caps")], engagements: [] }), /profiles\[0\]\.username/)
    await assert.rejects(() => saveXActivity(sql, { profiles: [], engagements: [{ from_user_id: SAM_X, rows: [{ ...row(LENA_X, "reply", 1), first_at: "2026-12-01T00:00:00.000Z" }] }] }),
      /dates must be in order/)
  })
})
