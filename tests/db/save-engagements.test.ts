// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). Each test rolls back.
// Seed: Sam (@sam_okafor_demo, X id 800000003) and Lena (@lena_ortiz_demo, X id 800000004) on X;
// Sam has replied to Lena 4 times and Lena quoted Sam once; both carry one X affiliation.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import type { XEngagement, XProfile } from "@/lib/ingest/x-posts"
import { saveXActivity, saveXIds, staleXHandles } from "@/lib/network/save-engagements"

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
      await saveXActivity(tx, { source: "x_api", profiles: [], engagements: [{ from_user_id: SAM_X, posts: 20, rows: [row(LENA_X, "reply", 2), row(LENA_X, "mention", 1)] }] })
      const got = await tx<{ kind: string; count: number }[]>`
        select kind, count from engagements where from_person_id = ${SAM} and to_person_id = ${LENA} order by kind`
      assert.deepEqual([...got], [{ kind: "mention", count: 1 }, { kind: "reply", count: 2 }], "the seed's 4 replies became the 2 the latest posts show")
    })
  })

  test("what an author's latest posts no longer show is removed; other authors' rows stay", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { source: "x_api", profiles: [], engagements: [{ from_user_id: SAM_X, posts: 20, rows: [] }] })
      const left = await tx<{ from_person_id: string }[]>`select from_person_id from engagements where platform = 'x'`
      assert.deepEqual(left.map((r) => r.from_person_id), [LENA])
    })
  })

  test("accounts that aren't people here are counted, never created", async () => {
    await inRollback(async (tx) => {
      const [before] = await tx<{ n: number }[]>`select count(*)::int as n from people`
      const summary = await saveXActivity(tx, { source: "x_api", profiles: [], engagements: [
        { from_user_id: SAM_X, posts: 20, rows: [row("777", "reply", 3, "stranger")] },
        { from_user_id: "778", posts: 20, rows: [row(LENA_X, "reply", 1)] },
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
      await saveXActivity(tx, { source: "x_api", profiles: [], engagements: [{ from_user_id: SAM_X, posts: 20, rows: [row("555", "quote", 1, "rae_new_demo")] }] })
      const [got] = await tx<{ count: number }[]>`select count from engagements where from_person_id = ${SAM} and to_person_id = ${NEW}`
      assert.equal(got?.count, 1)
    })
  })

  test("a profile fills the handle's X id and followers, and a bio only where the person has none", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, null)`
      await tx`insert into handles (platform, handle, person_id) values ('x', 'rae_new_demo', ${NEW})`
      const summary = await saveXActivity(tx, { source: "x_api", profiles: [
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
      const summary = await saveXActivity(tx, { source: "x_api", profiles: [profile(SAM_X, "sam_renamed")], engagements: [] })
      const [h] = await tx<{ platform_user_id: string | null }[]>`select platform_user_id from handles where handle = 'sam_renamed'`
      assert.equal(h.platform_user_id, null)
      assert.equal(summary.ids_conflicting, 0, "matched by id first, so the new username's row was never given it")
    })
  })

  test("a username now used by another X account is not that account: its badge and engagement don't land on the old person", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, 'Old owner')`
      await tx`insert into handles (platform, handle, person_id, platform_user_id) values ('x', 'recycled_name', ${NEW}, '999')`
      const summary = await saveXActivity(tx, { source: "x_api", profiles: [
        profile("555", "recycled_name", { affiliation: { name: "Glow Studio", key: "x:1" } }),
      ], engagements: [{ from_user_id: SAM_X, posts: 20, rows: [row("555", "reply", 2, "recycled_name")] }] })
      const [aff] = await tx<{ n: number }[]>`select count(*)::int as n from affiliations where person_id = ${NEW}`
      const [eng] = await tx<{ n: number }[]>`select count(*)::int as n from engagements where to_person_id = ${NEW}`
      assert.deepEqual([aff.n, eng.n, summary.profiles_matched, summary.engagements_unknown_target], [0, 0, 0, 1])
    })
  })

  test("an affiliate badge replaces the person's earlier one, and a badge that's gone is removed", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { source: "x_api", profiles: [
        profile(SAM_X, "sam_okafor_demo", { affiliation: { name: "Glow Studio", key: "x:555" } }),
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
        source: "x_api" as const,
        profiles: [profile(SAM_X, "sam_okafor_demo", { affiliation: { name: "Glow Studio", key: "x:555" } })],
        engagements: [{ from_user_id: SAM_X, posts: 20, rows: [row(LENA_X, "reply", 2)] }],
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
    await assert.rejects(() => saveXActivity(sql, { source: "x_api", profiles: [], engagements: [{ from_user_id: SAM_X, posts: 20, rows: [{ ...row(LENA_X, "reply", 1), kind: "like" as never }] }] }),
      /engagements\[0\]\.rows\[0\]\.kind/)
    await assert.rejects(() => saveXActivity(sql, { source: "x_api", profiles: [profile("12", "Has_Caps")], engagements: [] }), /profiles\[0\]\.username/)
    await assert.rejects(() => saveXActivity(sql, { source: "x_api", profiles: [], engagements: [{ from_user_id: SAM_X, posts: 20, rows: [{ ...row(LENA_X, "reply", 1), first_at: "2026-12-01T00:00:00.000Z" }] }] }),
      /dates must be in order/)
  })
})

describe("read times", () => {
  test("a refresh records when each profile and each account's posts were read, even with nothing found", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { source: "x_api", profiles: [profile(LENA_X, "lena_ortiz_demo")], engagements: [{ from_user_id: LENA_X, posts: 17, rows: [] }] })
      const [h] = await tx<{ fresh: boolean }[]>`select profile_read_at > now() - interval '1 minute' as fresh from handles where handle = 'lena_ortiz_demo'`
      assert.equal(h.fresh, true)
      const [s] = await tx<{ posts: number; fresh: boolean }[]>`
        select posts, scraped_at > now() - interval '1 minute' as fresh from post_scrapes where person_id = ${LENA} and platform = 'x'`
      assert.deepEqual({ ...s }, { posts: 17, fresh: true })
    })
  })

  test("only accounts not read within the window are picked, saying which part is stale", async () => {
    await inRollback(async (tx) => {
      await tx`update handles set profile_read_at = now() - interval '2 days' where platform = 'x' and handle = 'sam_okafor_demo'`
      // Sam: profile 2 days old, posts 7 days old (seed). Lena: never read.
      const week = await staleXHandles(tx, { days: 30 })
      assert.deepEqual(week.map((h) => [h.handle, h.profile, h.posts]), [["lena_ortiz_demo", true, true]])
      const fresh = await staleXHandles(tx, { days: 5 })
      assert.deepEqual(fresh.map((h) => [h.handle, h.profile, h.posts]), [["lena_ortiz_demo", true, true], ["sam_okafor_demo", false, true]])
    })
  })

  test("the pick is bounded, and refuses a window of zero days", async () => {
    await inRollback(async (tx) => {
      assert.equal((await staleXHandles(tx, { days: 30, limit: 1 })).length, 1)
      await assert.rejects(() => staleXHandles(tx, { days: 0 }), /days must be a whole number of at least 1/)
    })
  })
})

describe("where it came from", () => {
  test("a bio and name filled from a source say which source and when", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, null)`
      await tx`insert into handles (platform, handle, person_id, platform_user_id) values ('x', 'rae_new_demo', ${NEW}, '555')`
      await saveXActivity(tx, { source: "socialcrawl", profiles: [profile("555", "rae_new_demo", { name: "Rae", bio: "Ceramics" })], engagements: [] })
      const [p] = await tx<{ bio: string; bio_source: string; name_source: string; fresh: boolean }[]>`
        select field_sources->'bio'->>'source' as bio_source, field_sources->'name'->>'source' as name_source,
               (field_sources->'bio'->>'at')::timestamptz > now() - interval '1 minute' as fresh, bio
        from people where id = ${NEW}`
      assert.deepEqual({ ...p }, { bio_source: "socialcrawl", name_source: "socialcrawl", fresh: true, bio: "Ceramics" })
    })
  })

  test("a bio that was already there keeps no new source", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { source: "socialcrawl", profiles: [profile(SAM_X, "sam_okafor_demo", { bio: "Other" })], engagements: [] })
      const [p] = await tx<{ fs: Record<string, unknown> }[]>`select field_sources as fs from people where id = ${SAM}`
      assert.deepEqual(p.fs, {})
    })
  })

  test("a badge known only by name is saved under its source, and leaves another source's badge alone", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { source: "socialcrawl", profiles: [profile(SAM_X, "sam_okafor_demo", { affiliation: { name: "Glow Studio", key: "name:glow studio" } })], engagements: [] })
      const got = await tx<{ key: string; source: string }[]>`select key, source from affiliations where person_id = ${SAM} order by source`
      assert.deepEqual([...got], [{ key: "name:glow studio", source: "socialcrawl" }, { key: "x:800000099", source: "x_api" }])
    })
  })

  test("posts read are recorded with their source", async () => {
    await inRollback(async (tx) => {
      await saveXActivity(tx, { source: "apify", profiles: [], engagements: [{ from_user_id: LENA_X, posts: 20, rows: [] }] })
      const [s] = await tx<{ source: string }[]>`select source from post_scrapes where person_id = ${LENA}`
      assert.equal(s.source, "apify")
    })
  })
})

describe("saveXIds", () => {
  test("fills X ids on handles that have none, without counting the profile as read", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, 'Rae')`
      await tx`insert into handles (platform, handle, person_id) values ('x', 'rae_new_demo', ${NEW})`
      const summary = await saveXIds(tx, [{ handle: "rae_new_demo", x_id: "555" }, { handle: "nobody_here", x_id: "556" }, { handle: "sam_okafor_demo", x_id: "800000003" }])
      assert.deepEqual(summary, { set: 1, already: 1, conflicting: 0, unknown: 1 })
      const [h] = await tx<{ platform_user_id: string; profile_read_at: string | null }[]>`select platform_user_id, profile_read_at from handles where handle = 'rae_new_demo'`
      assert.deepEqual({ ...h }, { platform_user_id: "555", profile_read_at: null })
    })
  })

  test("an id another handle holds is not given to a second one", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, 'Rae')`
      await tx`insert into handles (platform, handle, person_id) values ('x', 'rae_new_demo', ${NEW})`
      const summary = await saveXIds(tx, [{ handle: "rae_new_demo", x_id: SAM_X }])
      assert.deepEqual(summary, { set: 0, already: 0, conflicting: 1, unknown: 0 })
    })
  })

  test("one id for two handles in the same call goes to one of them, instead of failing the whole save", async () => {
    await inRollback(async (tx) => {
      await tx`insert into people (id, name) values (${NEW}, 'Rae')`
      await tx`insert into handles (platform, handle, person_id) values ('x', 'rae_old_name', ${NEW}), ('x', 'rae_new_name', ${NEW})`
      const summary = await saveXIds(tx, [{ handle: "rae_old_name", x_id: "557" }, { handle: "rae_new_name", x_id: "557" }])
      assert.deepEqual(summary, { set: 1, already: 0, conflicting: 1, unknown: 0 })
      const got = await tx<{ n: number }[]>`select count(*)::int as n from handles where platform_user_id = '557'`
      assert.equal(got[0].n, 1)
    })
  })

  test("refuses an id that isn't a number", async () => {
    await assert.rejects(() => saveXIds(sql, [{ handle: "a", x_id: "12a" }]), /ids\[0\]\.x_id/)
  })
})
