// The plan that copies the live server's file-based network (lib/tools/network-data.ts) into
// the shapes saveImport and saveFollowingList take. No database here: tests/db covers the save.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { planDiskMigration, privateOwnersFromOverlay, withStoreUsers, type DiskNetwork } from "@/lib/network/disk-import"
import { parseImport } from "@/lib/network/save-import"

const id = (n: number) => `c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const AVA_USER = id(1), AVA = id(2), BEN_USER = id(3), BEN = id(4)
const JESS = id(10), KAI = id(11), LEO = id(12), MAX = id(13)
const at = "2026-12-01T00:00:00.000Z"

const person = (pid: string, name: string | null) => ({ id: pid, name, bio: null, city: null, followers: null, org: null, role: null, refreshed_at: at })
const tie = (user_id: string, person_id: string, x: Record<string, unknown> = {}) => ({
  user_id, person_id, i_follow: true, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0,
  phone: null, sources: ["ig_scrape"], updated_at: at, met_count: 0, last_met_at: null, email_count: 0, last_email_at: null, ...x,
})

function network(x: Partial<DiskNetwork> = {}): DiskNetwork {
  return {
    people: [person(AVA, "Ava"), person(BEN, "Ben"), person(JESS, "Jess"), person(KAI, "Kai"), person(LEO, null), person(MAX, "Max")],
    handles: [
      { platform: "instagram", handle: "ava.demo", person_id: AVA, url: null },
      { platform: "instagram", handle: "jess.demo", person_id: JESS, url: null },
      { platform: "x", handle: "kai_demo", person_id: KAI, url: null },
      { platform: "instagram", handle: "leo.demo", person_id: LEO, url: null },
    ],
    follows: [],
    users: [
      { id: AVA_USER, person_id: AVA, phone: "+14165550301", name: "Ava" },
      { id: BEN_USER, person_id: BEN, phone: "+14165550302", name: "Ben" },
    ],
    connections: [tie(AVA_USER, JESS), tie(AVA_USER, KAI, { sources: ["x_scrape"] }), tie(BEN_USER, JESS, { follows_me: true })],
    ...x,
  }
}

describe("planDiskMigration", () => {
  test("each user becomes one import holding their own person and everyone they're tied to", () => {
    const plan = planDiskMigration(network())
    assert.equal(plan.imports.length, 2)
    const ava = plan.imports.find((i) => (i.users as Array<{ id: string }>)[0].id === AVA_USER)!
    assert.deepEqual((ava.people as Array<{ id: string }>).map((p) => p.id).sort(), [AVA, JESS, KAI].sort())
    assert.deepEqual((ava.connections as Array<{ person_id: string }>).map((c) => c.person_id).sort(), [JESS, KAI].sort())
    assert.deepEqual((ava.handles as Array<{ handle: string }>).map((h) => h.handle).sort(), ["ava.demo", "jess.demo", "kai_demo"])
  })

  test("every planned import passes the import validator", () => {
    for (const file of planDiskMigration(network()).imports) assert.doesNotThrow(() => parseImport(file))
  })

  test("a person two users know appears in both imports under the same id", () => {
    const plan = planDiskMigration(network())
    const holders = plan.imports.filter((i) => (i.people as Array<{ id: string }>).some((p) => p.id === JESS))
    assert.equal(holders.length, 2)
  })

  const jessPrivate = [
    ...network().handles,
    { platform: "email", handle: "Jess@Example.com", person_id: JESS, url: null },
    { platform: "phone", handle: "+14165550399", person_id: JESS, url: null },
    { platform: "email", handle: "leo@example.com", person_id: LEO, url: null },
  ]
  const tiesTo = (plan: ReturnType<typeof planDiskMigration>, pid: string) =>
    plan.imports.flatMap((i) => (i.connections as Array<{ user_id: string; person_id: string; emails: string[]; phone: string | null }>).filter((c) => c.person_id === pid))

  // Whose contacts brought each address: the overlay records it (privateOwnersFromOverlay).
  const jessFromAva = [
    { user_id: AVA_USER, person_id: JESS, platform: "email", handle: "Jess@Example.com" },
    { user_id: AVA_USER, person_id: JESS, platform: "phone", handle: "+14165550399" },
  ]

  test("an email or phone goes only onto the tie of the user whose contacts it came from, never into shared handles", () => {
    const plan = planDiskMigration(network({
      handles: jessPrivate,
      connections: [tie(AVA_USER, JESS, { sources: ["contacts"] }), tie(AVA_USER, KAI, { sources: ["x_scrape"] }), tie(BEN_USER, JESS, { follows_me: true })],
    }), jessFromAva)
    const platforms = plan.imports.flatMap((i) => (i.handles as Array<{ platform: string }>).map((h) => h.platform))
    assert.ok(!platforms.includes("email") && !platforms.includes("phone"))
    assert.deepEqual(tiesTo(plan, JESS).map((c) => [c.user_id, c.emails, c.phone]), [
      [AVA_USER, ["jess@example.com"], "+14165550399"],
      [BEN_USER, [], null],
    ], "Ben only follows Jess on Instagram: her address isn't his")
    assert.equal(plan.skipped.private_handles, 1, "nothing records whose contacts Leo's address came from")
    for (const file of plan.imports) assert.doesNotThrow(() => parseImport(file))
  })

  test("an address whose user has since disconnected goes onto no tie, even when another user's contacts hold the person", () => {
    // Ava's Gmail brought Jess's email; Ben's phone brought her number; Ava disconnected Gmail.
    const plan = planDiskMigration(network({
      handles: jessPrivate,
      connections: [tie(BEN_USER, JESS, { sources: ["phone_contacts"] })],
    }), [
      { user_id: AVA_USER, person_id: JESS, platform: "email", handle: "jess@example.com" },
      { user_id: BEN_USER, person_id: JESS, platform: "phone", handle: "+14165550399" },
    ])
    assert.deepEqual(tiesTo(plan, JESS).map((c) => [c.user_id, c.emails, c.phone]), [[BEN_USER, [], "+14165550399"]])
    assert.equal(plan.skipped.private_handles_owner_gone, 1)
  })

  test("with no record of whose contacts an address came from, it goes onto no tie, even the only contact tie", () => {
    const plan = planDiskMigration(network({ handles: jessPrivate, connections: [tie(BEN_USER, JESS, { sources: ["gmail"] })] }))
    assert.deepEqual(tiesTo(plan, JESS).map((c) => [c.emails, c.phone]), [[[], null]])
    assert.equal(plan.skipped.private_handles, 3)
  })

  test("two users whose contacts both hold the address each get it", () => {
    const plan = planDiskMigration(network({
      handles: jessPrivate,
      connections: [tie(AVA_USER, JESS, { sources: ["gmail"] }), tie(BEN_USER, JESS, { sources: ["contacts"] })],
    }), [...jessFromAva, { user_id: BEN_USER, person_id: JESS, platform: "email", handle: "jess@example.com" }])
    assert.deepEqual(tiesTo(plan, JESS).map((c) => [c.user_id, c.emails]), [[AVA_USER, ["jess@example.com"]], [BEN_USER, ["jess@example.com"]]])
  })

  test("a recorded owner whose tie only follows the person gets no address", () => {
    const plan = planDiskMigration(network({ handles: jessPrivate, connections: [tie(AVA_USER, JESS)] }), jessFromAva)
    assert.deepEqual(tiesTo(plan, JESS).map((c) => [c.emails, c.phone]), [[[], null]])
    assert.equal(plan.skipped.private_handles_owner_gone, 2)
  })

  test("a tie's own phone wins over a phone handle", () => {
    const plan = planDiskMigration(network({
      handles: [...network().handles, { platform: "phone", handle: "+14165550399", person_id: JESS, url: null }],
      connections: [tie(AVA_USER, JESS, { phone: "+14165550398" })],
    }))
    assert.equal((plan.imports[0].connections as Array<{ phone: string }>)[0].phone, "+14165550398")
  })

  test("a user reached by an Apple ID email or on X is planned like any other", () => {
    const plan = planDiskMigration(network({
      users: [
        { id: AVA_USER, person_id: AVA, phone: "ava@icloud.com", name: "Ava" },
        { id: BEN_USER, person_id: BEN, phone: "x:12345", name: "Ben" },
      ],
    }))
    assert.equal(plan.imports.length, 2)
    for (const file of plan.imports) assert.doesNotThrow(() => parseImport(file))
  })

  test("a user whose address is no phone, Apple ID email, X id or web token is skipped and counted", () => {
    const plan = planDiskMigration(network({ users: [{ id: AVA_USER, person_id: AVA, phone: "4165550301", name: "Ava" }] }))
    assert.equal(plan.imports.length, 0)
    assert.equal(plan.skipped.users_without_address, 1)
  })

  test("a source the database doesn't know is dropped, and a tie left with no source is skipped, not guessed", () => {
    const plan = planDiskMigration(network({
      connections: [tie(AVA_USER, JESS, { sources: ["ig_scrape", "card"] }), tie(AVA_USER, KAI, { sources: ["card"] })],
    }))
    const ava = plan.imports[0]
    assert.deepEqual((ava.connections as Array<{ person_id: string; sources: string[] }>).map((c) => [c.person_id, c.sources]), [[JESS, ["ig_scrape"]]])
    assert.equal(plan.skipped.unknown_sources, 2)
    assert.equal(plan.skipped.connections_without_source, 1)
  })

  test("a tie's private topics and label are copied with it", () => {
    const plan = planDiskMigration(network({
      connections: [tie(AVA_USER, JESS, { sources: ["imessage"], topics: ["hockey"], label: "teammate" }), tie(AVA_USER, KAI)],
    }))
    const ties = plan.imports[0].connections as Array<{ person_id: string; topics?: string[]; label?: string | null }>
    assert.deepEqual(ties.map((c) => [c.person_id, c.topics, c.label]), [[JESS, ["hockey"], "teammate"], [KAI, [], null]])
    assert.doesNotThrow(() => parseImport(plan.imports[0]))
  })

  test("follows become partial following lists, one per follower and platform, by the followed account's handle", () => {
    const plan = planDiskMigration(network({
      follows: [
        { follower_id: JESS, followed_id: LEO, platform: "instagram", seen_at: at },
        { follower_id: JESS, followed_id: AVA, platform: "instagram", seen_at: at },
        { follower_id: KAI, followed_id: JESS, platform: "x", seen_at: at },
      ],
    }))
    const jess = plan.followingLists.find((l) => l.owner_id === JESS)!
    assert.equal(jess.platform, "instagram")
    assert.equal(jess.complete, false, "the disk never says a list was read to the end")
    assert.deepEqual(jess.accounts.map((a) => a.handle).sort(), ["ava.demo", "leo.demo"])
    assert.equal(plan.skipped.follows_without_handle, 1, "Jess has no X handle, so Kai's X follow can't be named")
  })

  test("a follow on a platform with no follows, or with no platform, is counted and left out", () => {
    const plan = planDiskMigration(network({
      follows: [
        { follower_id: JESS, followed_id: LEO, platform: "luma", seen_at: at },
        { follower_id: JESS, followed_id: AVA, seen_at: at } as unknown as DiskNetwork["follows"][number],
      ],
    }))
    assert.equal(plan.followingLists.length, 0)
    assert.equal(plan.skipped.follows_without_platform, 2)
  })

  test("people no user is tied to and nobody follows are counted as unreached", () => {
    const plan = planDiskMigration(network())
    assert.equal(plan.skipped.people_unreached, 2, "Leo and Max")
  })

  test("a user who exists only in the conversation store is planned with their ties, once", () => {
    const CARA_USER = id(5), CARA = id(6)
    const net = withStoreUsers(
      network({ people: [...network().people, person(CARA, "Cara")], connections: [...network().connections, tie(CARA_USER, MAX)] }),
      { users: [
        { id: CARA_USER, person_id: CARA, phone: "+14165550303", name: "Cara", city: null, created_at: at },
        { id: AVA_USER, person_id: AVA, phone: "+14165550301", name: "Ava", city: null, created_at: at },
      ] },
    )
    const plan = planDiskMigration(net)
    assert.equal(plan.imports.length, 3, "Ava is in both lists but planned once")
    const cara = plan.imports.find((i) => (i.users as Array<{ id: string }>)[0].id === CARA_USER)!
    assert.deepEqual((cara.connections as Array<{ person_id: string }>).map((c) => c.person_id), [MAX])
  })

  test("a store with no users list adds nothing", () => {
    assert.equal(withStoreUsers(network(), {}).users.length, 2)
  })

  test("two rows for one tie plan the person once, so the import still validates", () => {
    const plan = planDiskMigration(network({ connections: [tie(AVA_USER, JESS), tie(AVA_USER, JESS, { sources: ["imessage"] })] }))
    const ava = plan.imports[0]
    assert.deepEqual((ava.people as Array<{ id: string }>).map((p) => p.id), [AVA, JESS])
    assert.deepEqual((ava.handles as Array<{ handle: string }>).map((h) => h.handle), ["ava.demo", "jess.demo"])
    assert.doesNotThrow(() => parseImport(ava))
  })

  test("dirty fields are dropped and counted instead of stopping the run", () => {
    const plan = planDiskMigration(network({
      handles: [
        ...network().handles,
        { platform: "x", handle: " @ ", person_id: JESS, url: null },
        { platform: "instagram", handle: "Jess.Demo", person_id: KAI, url: null },
        { platform: "email", handle: "jess at example", person_id: JESS, url: null },
      ],
      connections: [
        tie(AVA_USER, JESS, { sources: ["contacts"], phone: "(416) 555-0199", topics: [" hockey ", "", "x".repeat(41), "hockey"], label: "x".repeat(31) }),
        tie(AVA_USER, KAI, { phone: "", label: " teammate " }),
      ],
    }), [{ user_id: AVA_USER, person_id: JESS, platform: "email", handle: "jess at example" }])
    const ava = plan.imports[0]
    assert.doesNotThrow(() => parseImport(ava))
    const ties = ava.connections as Array<{ person_id: string; phone: string | null; topics: string[]; label: string | null }>
    assert.deepEqual(ties.map((c) => [c.phone, c.topics, c.label]), [[null, ["hockey"], null], [null, [], "teammate"]])
    assert.deepEqual((ava.handles as Array<{ handle: string; person_id: string }>).map((h) => [h.handle, h.person_id]),
      [["ava.demo", AVA], ["jess.demo", JESS], ["kai_demo", KAI]], "Kai's copy of Jess's handle is not a second owner")
    assert.deepEqual(
      [plan.skipped.bad_phones, plan.skipped.bad_handles, plan.skipped.handles_of_another_person, plan.skipped.bad_topics, plan.skipped.bad_labels, plan.skipped.bad_emails],
      [2, 1, 1, 2, 1, 1])
  })

  test("an empty network plans nothing", () => {
    const plan = planDiskMigration({ people: [], handles: [], follows: [], users: [], connections: [] })
    assert.deepEqual([plan.imports.length, plan.followingLists.length], [0, 0])
  })
})

describe("privateOwnersFromOverlay", () => {
  const jess = person(JESS, "Jess")
  const email = { platform: "email", handle: "jess@example.com", person_id: JESS, url: null }
  const ig = { platform: "instagram", handle: "jess.demo", person_id: JESS, url: null }

  test("an address saved before owners were recorded belongs to the user whose contact tie was saved right after it", () => {
    assert.deepEqual(privateOwnersFromOverlay([
      ["person", jess, [email, ig]],
      ["connection", { user_id: AVA_USER, person_id: JESS, source: "gmail" }],
    ]), [{ user_id: AVA_USER, person_id: JESS, platform: "email", handle: "jess@example.com" }])
  })

  test("a recorded owner is used as given", () => {
    assert.deepEqual(privateOwnersFromOverlay([["person", jess, [email], BEN_USER]]),
      [{ user_id: BEN_USER, person_id: JESS, platform: "email", handle: "jess@example.com" }])
  })

  test("no owner when the next change isn't a contact tie to that person", () => {
    assert.deepEqual(privateOwnersFromOverlay([
      ["person", jess, [email]],
      ["follow", AVA, JESS, "instagram"],
      ["connection", { user_id: AVA_USER, person_id: JESS, source: "gmail" }],
    ]), [])
    assert.deepEqual(privateOwnersFromOverlay([
      ["person", jess, [email]],
      ["connection", { user_id: AVA_USER, person_id: JESS, source: "ig_scrape" }],
    ]), [], "a scraped follow doesn't bring an email")
    assert.deepEqual(privateOwnersFromOverlay([["person", jess, [email]]]), [])
  })

  test("a file that isn't a list of changes, or changes of other shapes, give no owners", () => {
    for (const bad of [null, {}, "x", [["person"]], [["person", null, null]], [[1, 2, 3]]]) assert.deepEqual(privateOwnersFromOverlay(bad), [])
  })
})
