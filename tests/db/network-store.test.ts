// The live network's writes and its load at startup (lib/network/network-store.ts), against a
// database loaded with supabase/seed.sql. Each change mirrors the in-memory function of the same
// name in lib/tools/network-data.ts. Each test rolls back.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { applyNetworkOps, loadNetwork, type NetworkOp } from "@/lib/network/network-store"
import { privateOwnersOf, toDatabaseOp } from "@/lib/tools/network-data"

const sql = db()
after(() => sql.end())

const person = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const user = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const id = (n: number) => `e0000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const AVERY = 1, PRIYA = 2
const at = "2026-12-01T00:00:00.000Z"

const rollback = new Error("rollback")
async function inRollback(body: (tx: postgres.TransactionSql) => Promise<void>) {
  await assert.rejects(
    sql.begin(async (tx) => {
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

const newPerson = (pid: string, name: string | null, handles: Array<[string, string]> = []): NetworkOp =>
  ["person", { id: pid, name, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: at } as never,
    handles.map(([platform, handle]) => ({ platform, handle, person_id: pid, url: null })) as never]
type Tie = { i_follow: boolean; follows_me: boolean; dm_count: number; last_dm_at: Date | null; email_count: number; met_count: number; phone: string | null; sources: string[]; topics: string[]; label: string | null; emails: string[] }
const tieOf = async (tx: postgres.TransactionSql, pid: string, owner = user(AVERY)) => (await tx<Tie[]>`
  select i_follow, follows_me, dm_count, last_dm_at, email_count, met_count, phone, sources, topics, label, emails
  from connections where user_id = ${owner} and person_id = ${pid}`)[0]

describe("applyNetworkOps", () => {
  test("a new person is saved with their public handles lowercased; an email or phone handle is not shared", async () => {
    await inRollback(async (tx) => {
      const result = await applyNetworkOps(tx, [newPerson(id(1), "Rae", [["instagram", "Rae_Live_Demo"], ["email", "rae@example.com"], ["eventbrite", "rae"]])])
      assert.deepEqual(result, { applied: 1, refused: [] })
      const [rae] = await tx<{ name: string }[]>`select name from people where id = ${id(1)}`
      assert.equal(rae.name, "Rae")
      const handles = await tx<{ platform: string; handle: string }[]>`select platform, handle from handles where person_id = ${id(1)}`
      assert.deepEqual([...handles], [{ platform: "instagram", handle: "rae_live_demo" }])
    })
  })

  test("a person already saved keeps their name, and a handle someone else holds stays theirs", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [newPerson(person(PRIYA), "Someone else's label", [["instagram", "priya_shah_demo"]]), newPerson(id(2), "Copy", [["instagram", "priya_shah_demo"]])])
      const [priya] = await tx<{ name: string }[]>`select name from people where id = ${person(PRIYA)}`
      assert.equal(priya.name, "Priya Shah")
      const [holder] = await tx<{ person_id: string }[]>`select person_id from handles where platform = 'instagram' and handle = 'priya_shah_demo'`
      assert.equal(holder.person_id, person(PRIYA))
    })
  })

  test("a connection merges as in memory: flags joined, larger counts, later dates, sources joined, phone kept", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [
        newPerson(id(3), "Kai"),
        ["connection", { user_id: user(AVERY), person_id: id(3), source: "gmail", email_count: 4, phone: "+14165550311", private: [{ platform: "email", handle: "Kai@Example.com" }] }],
        ["connection", { user_id: user(AVERY), person_id: id(3), source: "imessage", i_follow: true, dm_count: 9, last_dm_at: at, email_count: 2, phone: "+14165550312", topics: ["hockey"], label: "teammate" }],
      ])
      assert.deepEqual(await tieOf(tx, id(3)), {
        i_follow: true, follows_me: false, dm_count: 9, last_dm_at: new Date(at), email_count: 4, met_count: 0, phone: "+14165550311",
        sources: ["gmail", "imessage"], topics: ["hockey"], label: "teammate", emails: ["kai@example.com"],
      })
    })
  })

  test("a newer read replaces topics and the label; a write without them keeps them", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [
        newPerson(id(4), "Lee"),
        ["connection", { user_id: user(AVERY), person_id: id(4), source: "imessage", topics: ["hockey"], label: "teammate" }],
        ["connection", { user_id: user(AVERY), person_id: id(4), source: "imessage", topics: ["climbing"] }],
        ["connection", { user_id: user(AVERY), person_id: id(4), source: "gmail" }],
      ])
      const tie = await tieOf(tx, id(4))
      assert.deepEqual([tie.topics, tie.label], [["climbing"], "teammate"])
    })
  })

  test("a phone that isn't E.164 is left off the tie instead of losing the write", async () => {
    await inRollback(async (tx) => {
      const result = await applyNetworkOps(tx, [newPerson(id(5), "Mo"), ["connection", { user_id: user(AVERY), person_id: id(5), source: "phone_contacts", phone: "(416) 555-0199" }]])
      assert.deepEqual(result.refused, [])
      assert.equal((await tieOf(tx, id(5))).phone, null)
    })
  })

  test("a write the database refuses is dropped and reported, and the rest of the batch is saved", async () => {
    await inRollback(async (tx) => {
      const result = await applyNetworkOps(tx, [
        newPerson(id(6), "Ola"),
        ["connection", { user_id: user(AVERY), person_id: id(6), source: "myspace" }],
        ["connection", { user_id: user(AVERY), person_id: id(6), source: "gmail" }],
      ])
      assert.deepEqual(result, { applied: 2, refused: [{ op: "connection", code: "23514" }] })
      assert.deepEqual((await tieOf(tx, id(6))).sources, ["gmail"])
    })
  })

  test("a follow is saved once per platform, and one on a platform with no follows is skipped", async () => {
    await inRollback(async (tx) => {
      const result = await applyNetworkOps(tx, [newPerson(id(7), "Pat"), ["follow", person(AVERY), id(7), "instagram"], ["follow", person(AVERY), id(7), "instagram"], ["follow", person(AVERY), id(7), "luma"]])
      assert.deepEqual(result.refused, [], "skipped, not sent to be refused")
      const rows = await tx<{ platform: string }[]>`select platform from follows where follower_id = ${person(AVERY)} and followed_id = ${id(7)}`
      assert.deepEqual([...rows], [{ platform: "instagram" }])
    })
  })

  test("a follow from an export upload or a card is kept, so ranking finds the same paths after a restart", async () => {
    await inRollback(async (tx) => {
      const platforms = ["facebook", "snapchat", "telegram", "whatsapp", "discord", "youtube", "contacts", "manual"]
      const result = await applyNetworkOps(tx, [newPerson(id(8), "Quinn"), ...platforms.map((p) => ["follow", person(AVERY), id(8), p] as ["follow", string, string, string])])
      assert.deepEqual(result.refused, [])
      const rows = await tx<{ platform: string }[]>`select platform from follows where follower_id = ${person(AVERY)} and followed_id = ${id(8)} order by platform`
      assert.deepEqual(rows.map((r) => r.platform), [...platforms].sort())
    })
  })

  test("a user joining is saved with their person, and a later name fills it in", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [["user", { id: id(8), person_id: id(9), phone: "+14165550318", name: null }], ["user", { id: id(8), person_id: id(9), phone: "+14165550318", name: "Quinn" }]])
      const [row] = await tx<{ name: string; person_name: string }[]>`
        select u.name, p.name as person_name from users u join people p on p.id = u.person_id where u.id = ${id(8)}`
      assert.deepEqual(row, { name: "Quinn", person_name: "Quinn" })
    })
  })

  test("forgetting a source drops it, its counts, and any tie only it gave", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [
        newPerson(id(10), "Rho"), newPerson(id(11), "Sky"), newPerson(id(12), "Tam"),
        ["connection", { user_id: user(AVERY), person_id: id(10), source: "gmail", email_count: 5 }],
        ["connection", { user_id: user(AVERY), person_id: id(11), source: "gmail", email_count: 3 }],
        ["connection", { user_id: user(AVERY), person_id: id(11), source: "calendar", met_count: 2 }],
        ["connection", { user_id: user(AVERY), person_id: id(12), source: "calendar", met_count: 1 }],
        ["connection", { user_id: user(AVERY), person_id: id(12), source: "manual", met_count: 1 }],
        ["forget", user(AVERY), ["gmail", "calendar"]],
      ])
      assert.equal(await tieOf(tx, id(10)), undefined, "only Gmail gave the tie to Rho")
      assert.equal(await tieOf(tx, id(11)), undefined)
      const tam = await tieOf(tx, id(12))
      assert.deepEqual([tam.sources, tam.met_count], [["manual"], 1], "a meeting through StanOS stays")
    })
  })

  test("forgetting Gmail on a tie with other sources keeps the tie and clears the email count", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [
        newPerson(id(13), "Uma"),
        ["connection", { user_id: user(AVERY), person_id: id(13), source: "gmail", email_count: 5, last_email_at: at }],
        ["connection", { user_id: user(AVERY), person_id: id(13), source: "imessage", dm_count: 2 }],
        ["forget", user(AVERY), ["gmail"]],
      ])
      const uma = await tieOf(tx, id(13))
      assert.deepEqual([uma.sources, uma.email_count, uma.dm_count], [["imessage"], 0, 2])
    })
  })

  test("research fills only empty fields, and always moves refreshed_at", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [newPerson(id(14), "Val"), ["update", id(14), { role: "Founder", bio: "" }], ["update", id(14), { role: "Intern", org: "Acme", refreshed_at: "2026-12-05T00:00:00.000Z" }]])
      const [val] = await tx<{ role: string; org: string; bio: string | null; refreshed_at: Date }[]>`select role, org, bio, refreshed_at from people where id = ${id(14)}`
      assert.deepEqual(val, { role: "Founder", org: "Acme", bio: null, refreshed_at: new Date("2026-12-05T00:00:00.000Z") })
    })
  })

  test("applying the same changes twice leaves the same rows, so a retried batch is safe", async () => {
    await inRollback(async (tx) => {
      const ops: NetworkOp[] = [
        newPerson(id(15), "Wes", [["x", "wes_live_demo"]]),
        ["connection", { user_id: user(AVERY), person_id: id(15), source: "x_scrape", i_follow: true, dm_count: 3 }],
        ["follow", person(AVERY), id(15), "x"],
        ["update", id(15), { city: "Toronto" }],
      ]
      await applyNetworkOps(tx, ops)
      const first = await tieOf(tx, id(15))
      await applyNetworkOps(tx, ops)
      assert.deepEqual(await tieOf(tx, id(15)), first)
      const [n] = await tx<{ n: number }[]>`select count(*)::int as n from follows where followed_id = ${id(15)}`
      assert.equal(n.n, 1)
    })
  })
})

describe("users StanOS reaches without a phone", () => {
  test("a user who DMs on X, an Apple ID sender and a web card sign-up are saved, with their ties, and load back under the same address", async () => {
    const xUser = id(30), webUser = id(31), appleUser = id(32)
    const web = `web:${"cd".repeat(16)}`
    await inRollback(async (tx) => {
      const result = await applyNetworkOps(tx, [
        ["user", { id: xUser, person_id: id(40), phone: "x:1234567890", name: "Xavi" }],
        ["user", { id: webUser, person_id: id(41), phone: web, name: "Wren" }],
        ["user", { id: appleUser, person_id: id(42), phone: "Iris@iCloud.com", name: "Iris" }],
        ["connection", { user_id: xUser, person_id: person(PRIYA), source: "manual" }],
        ["connection", { user_id: webUser, person_id: person(PRIYA), source: "manual" }],
      ])
      assert.deepEqual(result.refused, [])
      const [x] = await tx<{ phone: string | null; x_user_id: string }[]>`select phone, x_user_id from users where id = ${xUser}`
      assert.deepEqual(x, { phone: null, x_user_id: "1234567890" })
      const loaded = await loadNetwork(tx)
      const phoneOf = (uid: string) => loaded.users.find((u) => u.id === uid)?.phone
      assert.deepEqual([phoneOf(xUser), phoneOf(webUser), phoneOf(appleUser)], ["x:1234567890", web, "iris@icloud.com"])
      assert.equal(loaded.connections.filter((c) => c.person_id === person(PRIYA) && [xUser, webUser].includes(c.user_id)).length, 2)
    })
  })

  test("a user whose address is none of these is refused and reported, not saved half-way", async () => {
    await inRollback(async (tx) => {
      const result = await applyNetworkOps(tx, [["user", { id: id(33), person_id: id(43), phone: "not-an-address", name: "Nope" }]])
      assert.deepEqual(result.refused, [{ op: "user", code: "22023" }])
      assert.equal((await tx`select 1 from people where id = ${id(43)}`).length, 0)
    })
  })
})

describe("loadNetwork", () => {
  test("reads back what was written, with a tie's emails and phone as that person's private handles", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [
        newPerson(id(16), "Xan", [["instagram", "xan_live_demo"]]),
        ["connection", { user_id: user(AVERY), person_id: id(16), source: "gmail", phone: "+14165550316", private: [{ platform: "email", handle: "xan@example.com" }], topics: ["design"] }],
      ])
      const net = await loadNetwork(tx)
      const handles = net.handles.filter((h) => h.person_id === id(16)).map((h) => `${h.platform}:${h.handle}`).sort()
      assert.deepEqual(handles, ["email:xan@example.com", "instagram:xan_live_demo", "phone:+14165550316"])
      const tie = net.connections.find((c) => c.person_id === id(16)) as unknown as Record<string, unknown>
      assert.deepEqual([tie.user_id, tie.sources, tie.topics, typeof tie.updated_at], [user(AVERY), ["gmail"], ["design"], "string"])
      assert.ok(net.users.some((u) => u.id === user(AVERY) && u.person_id === person(AVERY)))
      assert.ok(net.follows.some((f) => f.follower_id === person(AVERY)), "the seed's follows")
      assert.equal(net.people.find((p) => p.id === id(16))?.name, "Xan")
    })
  })

  test("loads from the pool, as the server does at startup", async () => {
    const net = await loadNetwork(sql)
    assert.ok(net.users.some((u) => u.id === user(AVERY)))
  })

  test("a load says whose private email and phone they are, so another user's write to the person carries neither", async () => {
    await inRollback(async (tx) => {
      await applyNetworkOps(tx, [
        newPerson(id(17), "Yara", [["instagram", "yara_live_demo"]]),
        ["connection", { user_id: user(AVERY), person_id: id(17), source: "contacts", phone: "+14165550317", private: [{ platform: "email", handle: "yara@example.com" }] }],
        ["connection", { user_id: user(PRIYA), person_id: id(17), source: "ig_scrape", i_follow: true }],
      ])
      const net = await loadNetwork(tx)
      assert.deepEqual(net.owners.filter((o) => o.person_id === id(17)).sort((a, b) => a.platform.localeCompare(b.platform)), [
        { user_id: user(AVERY), person_id: id(17), platform: "email", handle: "yara@example.com" },
        { user_id: user(AVERY), person_id: id(17), platform: "phone", handle: "+14165550317" },
      ])
      const priyaWrite = toDatabaseOp(["connection", { user_id: user(PRIYA), person_id: id(17), source: "ig_scrape", follows_me: true }], net.handles, privateOwnersOf(net.owners))
      assert.deepEqual(await applyNetworkOps(tx, [priyaWrite]), { applied: 1, refused: [] })
      const priya = await tieOf(tx, id(17), user(PRIYA))
      assert.deepEqual([priya.emails, priya.phone, priya.follows_me], [[], null, true])
      assert.deepEqual((await tieOf(tx, id(17))).emails, ["yara@example.com"], "Avery keeps hers")
    })
  })
})
