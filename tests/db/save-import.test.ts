// Runs against a database loaded with supabase/seed.sql (DATABASE_URL). Each test rolls
// back, except the lock test, which needs two real transactions and cleans up.
import assert from "node:assert/strict"
import { after, describe, test } from "node:test"
import type postgres from "postgres"
import { db } from "@/lib/db/client"
import { postgresNetworkReader } from "@/lib/network/reader"
import { CONNECTION_SOURCES, HANDLE_PLATFORMS, parseImport, saveFollowingList, saveImport } from "@/lib/network/save-import"
import { findPaths } from "@/lib/ranking/find-paths.ts"
import { blockedOnLock } from "./locks.ts"

const sql = db()
after(() => sql.end())


const seedPerson = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const seedUser = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const AVERY = 1, PRIYA = 2, SAM = 3, LENA = 4, NOOR = 5, MIA = 7, JESS = 9
const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`

type Contact = {
  id: string
  name?: string
  org?: string
  role?: string
  handles?: Array<[platform: string, handle: string]>
  phone?: string
  i_follow?: boolean
  follows_me?: boolean
  dm_count?: number
  met_count?: number
  sources?: string[]
  topics?: string[]
  label?: string
  emails?: string[]
}

/** An import in `npm run ingest`'s shape, for a user identified by phone. */
function importFile(user: { n: number; phone: string; handles?: Array<[string, string]> }, contacts: Contact[]) {
  const userId = id(1000 + user.n)
  const self = id(2000 + user.n)
  return parseImport({
    users: [{ id: userId, person_id: self, phone: user.phone, name: `User ${user.n}` }],
    people: [{ id: self, name: `User ${user.n}` }, ...contacts.map((c) => ({ id: c.id, name: c.name ?? null, org: c.org ?? null, role: c.role ?? null }))],
    handles: [
      ...(user.handles ?? []).map(([platform, handle]) => ({ platform, handle, person_id: self })),
      ...contacts.flatMap((c) => (c.handles ?? []).map(([platform, handle]) => ({ platform, handle, person_id: c.id }))),
    ],
    connections: contacts.map((c) => ({
      user_id: userId, person_id: c.id, i_follow: c.i_follow ?? false, follows_me: c.follows_me ?? false,
      dm_count: c.dm_count ?? 0, met_count: c.met_count ?? 0, phone: c.phone ?? null, sources: c.sources ?? ["ig_export"],
      topics: c.topics, label: c.label, emails: c.emails,
    })),
  })
}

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

const count = async (tx: postgres.TransactionSql, table: "people" | "users" | "handles") =>
  (await tx<{ n: number }[]>`select count(*)::int as n from ${tx(table)}`)[0].n

describe("saveImport", () => {
  test("a new user's import creates them, matches people already known by handle, and feeds find_paths", async () => {
    await inRollback(async (tx) => {
      const file = importFile({ n: 1, phone: "+14165550190", handles: [["instagram", "new_user_demo"]] }, [
        { id: id(1), name: "P", handles: [["instagram", "priya_shah_demo"]], i_follow: true, follows_me: true, dm_count: 5 },
        { id: id(2), handles: [["instagram", "jess_moreau_demo"]], i_follow: true },
        { id: id(3), name: "Rae", handles: [["instagram", "rae_new_demo"]], i_follow: true, follows_me: true },
      ])
      const peopleBefore = await count(tx, "people")
      const summary = await saveImport(tx, file)
      assert.deepEqual(summary, {
        user_id: id(1001), user_created: true, people_created: 2, people_matched: 2, people_unmerged: 0,
        handles_added: 2, connections: 3, follows: 5,
        remapped: { [id(1)]: seedPerson(PRIYA), [id(2)]: seedPerson(JESS) },
      })
      assert.equal(await count(tx, "people"), peopleBefore + 2, "the user and Rae are new; Priya and Jess are not")

      const [priya] = await tx<{ name: string; dm_count: number }[]>`
        select p.name, c.dm_count from connections c join people p on p.id = c.person_id
        where c.user_id = ${id(1001)} and c.person_id = ${seedPerson(PRIYA)}`
      assert.equal(priya.name, "Priya Shah", "a contact's own label doesn't replace a known name")
      assert.equal(priya.dm_count, 5)

      // Priya and Jess follow each other in the seed, so the new user now has a path to Jess.
      const intros: unknown[] = []
      const result = await findPaths(
        { user_id: id(1001), request_id: "t", target_ids: [seedPerson(JESS)] },
        postgresNetworkReader(tx),
        { async insertProposed(rows) { intros.push(...rows) } },
        { now: new Date(), perTarget: 3 },
      )
      assert.deepEqual(result.paths.map((p) => p.friend_id), [seedPerson(PRIYA)])
    })
  })

  test("saving the same file twice changes nothing but timestamps", async () => {
    await inRollback(async (tx) => {
      const file = importFile({ n: 2, phone: "+14165550192" }, [
        { id: id(11), handles: [["instagram", "priya_shah_demo"]], i_follow: true, dm_count: 5, sources: ["ig_export", "contacts"] },
        { id: id(12), name: "Rae", handles: [["instagram", "rae_new_demo"]], follows_me: true },
      ])
      await saveImport(tx, file)
      const people = await count(tx, "people")
      const second = await saveImport(tx, file)
      assert.equal(second.user_created, false)
      assert.equal(second.people_created, 0)
      assert.equal(second.handles_added, 0)
      assert.equal(await count(tx, "people"), people)
      const [priya] = await tx<{ dm_count: number; sources: string[] }[]>`
        select dm_count, sources from connections where user_id = ${id(1002)} and person_id = ${seedPerson(PRIYA)}`
      assert.equal(priya.dm_count, 5, "counts are snapshots, not added up")
      assert.deepEqual(priya.sources, ["contacts", "ig_export"])
    })
  })

  test("an existing user is found by phone, and their stronger saved tie is kept", async () => {
    await inRollback(async (tx) => {
      const users = await count(tx, "users")
      const summary = await saveImport(tx, importFile({ n: 3, phone: "+14165550101" }, [
        { id: id(21), handles: [["instagram", "priya_shah_demo"]], dm_count: 5, met_count: 2, sources: ["contacts"] },
      ]))
      assert.equal(summary.user_id, seedUser(AVERY))
      assert.equal(summary.user_created, false)
      assert.equal(await count(tx, "users"), users)
      const [priya] = await tx<{ dm_count: number; met_count: number; i_follow: boolean; sources: string[] }[]>`
        select dm_count, met_count, i_follow, sources from connections
        where user_id = ${seedUser(AVERY)} and person_id = ${seedPerson(PRIYA)}`
      assert.equal(priya.dm_count, 40, "the seed's 40 DMs beat the import's 5")
      assert.equal(priya.met_count, 2)
      assert.equal(priya.i_follow, true, "a follow isn't undone by an import that doesn't mention it")
      assert.deepEqual(priya.sources, ["contacts", "ig_export", "ig_scrape"], "the import's source is added to the seed's two")
    })
  })

  test("a contact with only a phone matches a StanOS user, but not a person in someone else's contacts", async () => {
    await inRollback(async (tx) => {
      await tx`update connections set phone = '+14165550177' where user_id = ${seedUser(AVERY)} and person_id = ${seedPerson(MIA)}`
      await saveImport(tx, importFile({ n: 4, phone: "+14165550194" }, [
        { id: id(31), phone: "+14165550104", sources: ["contacts"] },
        { id: id(32), phone: "+14165550177", sources: ["contacts"] },
      ]))
      const rows = await tx<{ person_id: string }[]>`
        select person_id from connections where user_id = ${id(1004)} order by person_id`
      assert.deepEqual(rows.map((r) => r.person_id).sort(), [seedPerson(LENA), id(32)].sort())
    })
  })

  test("a contact with only a phone matches a person in the user's own earlier contacts", async () => {
    await inRollback(async (tx) => {
      await tx`update connections set phone = '+14165550177' where user_id = ${seedUser(AVERY)} and person_id = ${seedPerson(MIA)}`
      const summary = await saveImport(tx, importFile({ n: 4, phone: "+14165550101" }, [
        { id: id(32), phone: "+14165550177", met_count: 1, sources: ["contacts"] },
      ]))
      assert.equal(summary.people_created, 0)
      const rows = await tx<{ person_id: string }[]>`
        select person_id from connections where user_id = ${seedUser(AVERY)} and phone = '+14165550177'`
      assert.deepEqual(rows.map((r) => r.person_id), [seedPerson(MIA)])
    })
  })

  test("a phone two people share in the user's own contacts matches neither", async () => {
    await inRollback(async (tx) => {
      await tx`update connections set phone = '+14165550178' where user_id = ${seedUser(AVERY)} and person_id in (${seedPerson(MIA)}, ${seedPerson(NOOR)})`
      const summary = await saveImport(tx, importFile({ n: 5, phone: "+14165550101" }, [
        { id: id(41), phone: "+14165550178", sources: ["contacts"] },
      ]))
      assert.equal(summary.people_created, 1, "a new person for the shared number")
    })
  })

  test("a person whose handles belong to two existing people joins the first, and both stay separate", async () => {
    await inRollback(async (tx) => {
      const summary = await saveImport(tx, importFile({ n: 6, phone: "+14165550196" }, [
        { id: id(51), handles: [["instagram", "noor_haddad_demo"], ["x", "lena_ortiz_demo"]], i_follow: true },
      ]))
      assert.equal(summary.people_unmerged, 1)
      const [row] = await tx<{ person_id: string }[]>`select person_id from connections where user_id = ${id(1006)}`
      assert.equal(row.person_id, seedPerson(NOOR))
      const [lena] = await tx<{ person_id: string }[]>`select person_id from handles where platform = 'x' and handle = 'lena_ortiz_demo'`
      assert.equal(lena.person_id, seedPerson(LENA))
    })
  })

  test("two rows of one file that turn out to be one person become one connection", async () => {
    await inRollback(async (tx) => {
      const summary = await saveImport(tx, importFile({ n: 7, phone: "+14165550197" }, [
        { id: id(61), handles: [["instagram", "priya_shah_demo"]], i_follow: true, dm_count: 3 },
        { id: id(62), phone: "+14165550102", met_count: 2, sources: ["contacts"] },
      ]))
      assert.equal(summary.connections, 1)
      const [priya] = await tx<{ dm_count: number; met_count: number; phone: string; sources: string[] }[]>`
        select dm_count, met_count, phone, sources from connections where user_id = ${id(1007)} and person_id = ${seedPerson(PRIYA)}`
      assert.deepEqual(priya, { dm_count: 3, met_count: 2, phone: "+14165550102", sources: ["contacts", "ig_export"] })
    })
  })

  test("a tie's topics and label are saved; a later import's replace them, and an import without them keeps them", async () => {
    await inRollback(async (tx) => {
      const user = { n: 12, phone: "+14165550212" }
      const priya = (x: Partial<Contact>) => importFile(user, [{ id: id(91), handles: [["instagram", "priya_shah_demo"]], sources: ["imessage"], ...x }])
      const tie = async () => (await tx<{ topics: string[]; label: string | null }[]>`
        select topics, label from connections where user_id = ${id(1012)} and person_id = ${seedPerson(PRIYA)}`)[0]
      await saveImport(tx, priya({ topics: ["hockey", "fundraising"], label: "teammate" }))
      assert.deepEqual(await tie(), { topics: ["hockey", "fundraising"], label: "teammate" })
      await saveImport(tx, priya({ topics: ["climbing"] }))
      assert.deepEqual(await tie(), { topics: ["climbing"], label: "teammate" }, "a newer read of the texts replaces the topics; the label stays")
      await saveImport(tx, priya({ sources: ["ig_export"] }))
      assert.deepEqual(await tie(), { topics: ["climbing"], label: "teammate" }, "an import with no topics, e.g. an Instagram export, keeps them")
      await saveImport(tx, priya({ label: "cofounder" }))
      assert.equal((await tie()).label, "cofounder", "a newer label replaces the old one")
    })
  })

  test("a tie's emails are kept on the user's connection, joined across imports, and never become shared handles", async () => {
    await inRollback(async (tx) => {
      const user = { n: 15, phone: "+14165550215" }
      const rae = (emails: string[]) => importFile(user, [{ id: id(95), name: "Rae", handles: [["instagram", "rae_mail_demo"]], sources: ["gmail"], emails }])
      await saveImport(tx, rae(["rae@example.com"]))
      await saveImport(tx, rae(["rae@work.example", "rae@example.com"]))
      const [tie] = await tx<{ emails: string[] }[]>`select emails from connections where user_id = ${id(1015)}`
      assert.deepEqual(tie.emails, ["rae@example.com", "rae@work.example"])
      const [shared] = await tx<{ n: number }[]>`select count(*)::int as n from handles where handle like 'rae@%'`
      assert.equal(shared.n, 0)
    })
  })

  test("two rows of one file that are one person combine their topics, up to 6, and keep the first label", async () => {
    await inRollback(async (tx) => {
      await saveImport(tx, importFile({ n: 14, phone: "+14165550214" }, [
        { id: id(93), handles: [["instagram", "priya_shah_demo"]], topics: ["hockey", "climbing", "rent"], label: "teammate" },
        { id: id(94), phone: "+14165550102", sources: ["contacts"], topics: ["climbing", "a", "b", "c", "d"], label: "neighbour" },
      ]))
      const [tie] = await tx<{ topics: string[]; label: string }[]>`
        select topics, label from connections where user_id = ${id(1014)} and person_id = ${seedPerson(PRIYA)}`
      assert.deepEqual(tie, { topics: ["hockey", "climbing", "rent", "a", "b", "c"], label: "teammate" })
    })
  })

  test("a contact who is the user themselves is not saved as a connection", async () => {
    await inRollback(async (tx) => {
      const summary = await saveImport(tx, importFile({ n: 8, phone: "+14165550101" }, [
        { id: id(71), handles: [["instagram", "avery_lin_demo"]], i_follow: true },
      ]))
      assert.equal(summary.connections, 0)
      assert.equal(summary.follows, 0)
    })
  })

  test("a new phone whose handle belongs to an existing user is refused, and nothing is written", async () => {
    await inRollback(async (tx) => {
      await assert.rejects(
        saveImport(tx, importFile({ n: 9, phone: "+14165550199", handles: [["instagram", "avery_lin_demo"]] }, [
          { id: id(81), name: "Rae", handles: [["instagram", "rae_new_demo"]] },
        ])),
        /already a StanOS user with another phone/,
      )
      // Counts only this import's rows: other test files commit people while this one runs.
      const [left] = await tx<{ users: number; people: number; handles: number }[]>`
        select (select count(*)::int from users where phone = '+14165550199') as users,
               (select count(*)::int from people where id in (${id(81)}, ${id(2009)})) as people,
               (select count(*)::int from handles where handle = 'rae_new_demo') as handles`
      assert.deepEqual(left, { users: 0, people: 0, handles: 0 })
    })
  })

  test("two rows that are one existing person fill its empty fields from both", async () => {
    await inRollback(async (tx) => {
      await saveImport(tx, importFile({ n: 13, phone: "+14165550183" }, [
        { id: id(111), name: "Someone else's label", org: "Okafor Events", handles: [["instagram", "sam_okafor_demo"]] },
        { id: id(112), role: "Founder", handles: [["x", "sam_okafor_demo"]] },
      ]))
      const [sam] = await tx<{ name: string; org: string; role: string }[]>`select name, org, role from people where id = ${seedPerson(SAM)}`
      assert.deepEqual(sam, { name: "Sam Okafor", org: "Okafor Events", role: "Founder" })
    })
  })

  test("an existing user with no name gets the import's name; their person keeps its own", async () => {
    await inRollback(async (tx) => {
      await tx`update users set name = null where id = ${seedUser(AVERY)}`
      await saveImport(tx, importFile({ n: 14, phone: "+14165550101" }, []))
      const [avery] = await tx<{ user_name: string; person_name: string }[]>`
        select u.name as user_name, p.name as person_name from users u join people p on p.id = u.person_id where u.id = ${seedUser(AVERY)}`
      assert.deepEqual(avery, { user_name: "User 14", person_name: "Avery Lin" })
    })
  })

  test("a new user whose id is taken by another user is refused with a clear error", async () => {
    await inRollback(async (tx) => {
      const file = importFile({ n: 15, phone: "+14165550185" }, [])
      await assert.rejects(saveImport(tx, { ...file, user: { ...file.user, id: seedUser(PRIYA) } }), /users\[0\]\.id belongs to another StanOS user/)
    })
  })

  test("a phone in one user's contacts doesn't show another user the handles on that contact card", async () => {
    await inRollback(async (tx) => {
      // Alice's card ties a number to an Instagram account; only she knows that tie.
      await saveImport(tx, importFile({ n: 20, phone: "+14165550120" }, [
        { id: id(301), name: "Jess Alt", phone: "+14165550121", handles: [["instagram", "jess_alt_demo"]], sources: ["contacts"] },
      ]))
      await saveImport(tx, importFile({ n: 21, phone: "+14165550122" }, [
        { id: id(311), phone: "+14165550121", sources: ["contacts"] },
      ]))
      const seen = await tx<{ handle: string }[]>`
        select h.handle from connections c join handles h on h.person_id = c.person_id
        where c.user_id = ${id(1021)}`
      assert.deepEqual(seen.map((r) => r.handle), [], "Bob sees a handle that only Alice's contact card tied to this number")
    })
  })

  test("a new user whose number is in someone else's contacts gets a person of their own", async () => {
    await inRollback(async (tx) => {
      await tx`update connections set phone = '+14165550186' where user_id = ${seedUser(AVERY)} and person_id = ${seedPerson(MIA)}`
      const summary = await saveImport(tx, importFile({ n: 16, phone: "+14165550186" }, []))
      assert.equal(summary.people_created, 1)
      const [user] = await tx<{ person_id: string }[]>`select person_id from users where phone = '+14165550186'`
      assert.equal(user.person_id, id(2016))
    })
  })

  test("follow flags become follows on the source's platform, without marking any list complete", async () => {
    await inRollback(async (tx) => {
      const summary = await saveImport(tx, importFile({ n: 17, phone: "+14165550187" }, [
        { id: id(121), handles: [["instagram", "priya_shah_demo"]], i_follow: true, follows_me: true },
        { id: id(122), handles: [["x", "lena_ortiz_demo"]], i_follow: true, sources: ["x_export"] },
        { id: id(123), name: "Phone only", phone: "+14165550188", i_follow: true, sources: ["contacts"] },
      ]))
      assert.equal(summary.follows, 3)
      const me = (await tx<{ person_id: string }[]>`select person_id from users where phone = '+14165550187'`)[0].person_id
      const rows = await tx<{ follower_id: string; followed_id: string; platform: string }[]>`
        select follower_id, followed_id, platform from follows where ${me} in (follower_id, followed_id)
        order by platform, follower_id = ${me}`
      assert.deepEqual(rows.map((r) => [r.follower_id === me ? "me" : r.follower_id, r.followed_id === me ? "me" : r.followed_id, r.platform]), [
        [seedPerson(PRIYA), "me", "instagram"],
        ["me", seedPerson(PRIYA), "instagram"],
        ["me", seedPerson(LENA), "x"],
      ])
      const scrapes = await tx`select 1 from following_scrapes where person_id = ${me}`
      assert.equal(scrapes.length, 0, "an export's follows are not a complete following list")
    })
  })

  test("a follow seen on two platforms survives a complete list from one of them", async () => {
    await inRollback(async (tx) => {
      const summary = await saveImport(tx, importFile({ n: 19, phone: "+14165550179" }, [
        { id: id(131), handles: [["instagram", "priya_shah_demo"]], i_follow: true, sources: ["ig_export", "ig_scrape", "x_export"] },
      ]))
      assert.equal(summary.follows, 2, "one per platform, not one per source")
      const me = (await tx<{ person_id: string }[]>`select person_id from users where phone = '+14165550179'`)[0].person_id
      // The user has since unfollowed Priya on Instagram.
      await saveFollowingList(tx, { owner_id: me, platform: "instagram", accounts: [], complete: true })
      const rows = await tx<{ platform: string }[]>`select platform from follows where follower_id = ${me} and followed_id = ${seedPerson(PRIYA)}`
      assert.deepEqual(rows.map((r) => r.platform), ["x"])
    })
  })

  test("every statement of a save runs under the 5 second timeout", async () => {
    await inRollback(async (tx) => {
      await tx`set local statement_timeout = 0`
      await saveImport(tx, importFile({ n: 18, phone: "+14165550184" }, []))
      const [row] = await tx<{ statement_timeout: string }[]>`show statement_timeout`
      assert.equal(row.statement_timeout, "5s")
    })
  })

  test("a failure partway through leaves no part of the import", async () => {
    await inRollback(async (tx) => {
      await tx`create function pg_temp.refuse() returns trigger language plpgsql as $$ begin raise exception 'follows unavailable'; end $$`
      await tx`create trigger refuse_follows before insert on follows for each row execute function pg_temp.refuse()`
      const [people, users, handles] = [await count(tx, "people"), await count(tx, "users"), await count(tx, "handles")]
      await assert.rejects(
        saveImport(tx, importFile({ n: 10, phone: "+14165550189" }, [
          { id: id(91), name: "Rae", handles: [["instagram", "rae_new_demo"]], i_follow: true },
        ])),
        /follows unavailable/,
      )
      assert.deepEqual([await count(tx, "people"), await count(tx, "users"), await count(tx, "handles")], [people, users, handles])
    })
  })

  test("an import waits for another writer creating people, then uses the person it created", async () => {
    const raced = id(101)
    const phone = "+14165550181"
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const holding = new Promise<void>((r) => (locked = r))
    let holder: Promise<unknown> = Promise.resolve()
    try {
      // Another save holds the lock and is about to add @shared_new_demo.
      holder = sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext('stanos:save_import'))`
        locked()
        await gate
        await tx`insert into people (id, name) values (${raced}, 'Shared')`
        await tx`insert into handles (platform, handle, person_id) values ('instagram', 'shared_new_demo', ${raced})`
      })
      await holding
      const saving = saveImport(sql, importFile({ n: 11, phone }, [
        { id: id(102), handles: [["instagram", "shared_new_demo"]], i_follow: true },
      ]))
      await blockedOnLock(sql)
      release()
      await holder
      const summary = await saving
      assert.equal(summary.people_created, 1, "only the user's own person is new")
      const rows = await sql<{ person_id: string }[]>`
        select c.person_id from connections c join users u on u.id = c.user_id where u.phone = ${phone}`
      assert.deepEqual(rows.map((r) => r.person_id), [raced])
    } finally {
      release()
      await holder.catch(() => {})
      await sql`delete from users where phone = ${phone}`
      await sql`delete from people where id = any(${[raced, id(102), id(2011)]}::uuid[])`
    }
  })
})

describe("the import's lists of platforms and sources", () => {
  const allowed = async (constraint: string) => {
    const [row] = await sql<{ def: string }[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conname = ${constraint}`
    return [...row.def.matchAll(/'([a-z_:]+)'::text/g)].map((m) => m[1]).sort()
  }
  test("match the schema's check constraints", async () => {
    assert.deepEqual(await allowed("handles_platform_check"), [...HANDLE_PLATFORMS].sort())
    assert.deepEqual(await allowed("connections_sources_check"), [...CONNECTION_SOURCES].sort())
  })
})
