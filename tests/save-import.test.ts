import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { Merged } from "@/lib/ingest/merge.ts"
import { toNetwork } from "@/lib/ingest/network.ts"
import { parseImport } from "@/lib/network/save-import"

const USER = "a0000000-0000-4000-8000-000000000001"

function contact(key: string, extra: Partial<Merged> = {}): Merged {
  return {
    key, name: null, handles: [], emails: [], phones: [], org: null, role: null, sources: ["ig_export"],
    i_follow: false, follows_me: false, dm_count: 0, last_dm_at: null, comment_count: 0, like_count: 0,
    met_count: 0, last_met_at: null, email_count: 0, last_email_at: null, connected_on: null, merged_by_name: false,
    ...extra,
  }
}

// What `npm run ingest` writes, so the parser is checked against the real producer.
function ingestOutput(phone: string | null = "+14165550190") {
  return toNetwork(
    [
      contact("ig:rae", { name: "Rae", handles: [{ platform: "instagram", handle: "Rae_Demo" }], i_follow: true, dm_count: 4 }),
      contact("p:+14165550191", { phones: ["+14165550191"], sources: ["contacts"] }),
    ],
    { id: USER, name: "New User", phone, handles: [{ platform: "instagram", handle: "new_user_demo" }] },
  )
}

const mutate = (f: (raw: Record<string, any>) => void) => {
  const raw = JSON.parse(JSON.stringify(ingestOutput()))
  f(raw)
  return raw
}

describe("parseImport", () => {
  it("accepts what npm run ingest writes, lowercasing handles", () => {
    const parsed = parseImport(ingestOutput())
    assert.equal(parsed.user.phone, "+14165550190")
    assert.equal(parsed.people.length, 3)
    assert.deepEqual(parsed.handles.map((h) => h.handle).sort(), ["new_user_demo", "rae_demo"])
    assert.equal(parsed.connections.length, 2)
    assert.equal(parsed.connections.find((c) => c.phone)?.phone, "+14165550191")
  })

  it("drops a leading @ from handles, so @rae_demo matches rae_demo", () => {
    const parsed = parseImport(mutate((raw) => { for (const h of raw.handles) h.handle = `@${h.handle}` }))
    assert.deepEqual(parsed.handles.map((h) => h.handle).sort(), ["new_user_demo", "rae_demo"])
  })

  it("keeps a tie's topics and label, trimmed, and reads missing or blank ones as none", () => {
    const parsed = parseImport(mutate((raw) => {
      raw.connections[0].topics = [" hockey ", "fundraising", "hockey"]
      raw.connections[0].label = " college roommate "
      raw.connections[1].label = "  "
    }))
    assert.deepEqual([parsed.connections[0].topics, parsed.connections[0].label], [["hockey", "fundraising"], "college roommate"])
    assert.deepEqual([parsed.connections[1].topics, parsed.connections[1].label], [[], null])
  })

  it("keeps a tie's email addresses lowercased and once each, and reads none as an empty list", () => {
    const parsed = parseImport(mutate((raw) => { raw.connections[0].emails = [" Rae@Example.com", "rae@example.com", "rae@work.example"] }))
    assert.deepEqual([parsed.connections[0].emails, parsed.connections[1].emails], [["rae@example.com", "rae@work.example"], []])
  })

  it("accepts a user with no connections yet", () => {
    const parsed = parseImport(toNetwork([], { id: USER, phone: "+14165550190" }))
    assert.equal(parsed.connections.length, 0)
  })

  it("requires how StanOS reaches the user: a phone, an Apple ID email, an X id or a web token", () => {
    assert.throws(() => parseImport(ingestOutput(null)), /users\[0\]\.phone must be a phone, an Apple ID email, x:<id> or web:<token>/)
  })

  const rejects: Array<[string, (raw: Record<string, any>) => void, RegExp]> = [
    ["users that aren't a list", (raw) => { raw.users = "x" }, /users must be an array/],
    ["two users in one file", (raw) => { raw.users.push({ ...raw.users[0] }) }, /users must hold exactly the one user/],
    ["a user's address that is none of those", (raw) => { raw.users[0].phone = "416-555-0190" }, /users\[0\]\.phone must be a phone, an Apple ID email/],
    ["a person id that isn't a uuid", (raw) => { raw.people[1].id = "rae" }, /people\[1\]\.id must be a uuid/],
    ["an unknown platform", (raw) => { raw.handles[0].platform = "myspace" }, /handles\[0\]\.platform is not a known platform/],
    ["a blank handle", (raw) => { raw.handles[1].handle = "  " }, /handles\[1\]\.handle must be non-empty text/],
    ["a handle that is only an @", (raw) => { raw.handles[1].handle = "@" }, /handles\[1\]\.handle must be non-empty text/],
    ["no users", (raw) => { raw.users = [] }, /users must hold exactly the one user/],
    ["one person listed twice", (raw) => { raw.people.push({ ...raw.people[1] }) }, /people\[3\]\.id is listed twice/],
    ["one handle given to two people", (raw) => {
      const other = raw.people.find((p: { id: string }) => p.id !== raw.handles[0].person_id).id
      raw.handles.push({ ...raw.handles[0], person_id: other })
    }, /handles\[2\] gives instagram:\S+ to a second person/],
    ["a connection's phone not in E.164", (raw) => { raw.connections[0].phone = "555-0191" }, /connections\[0\]\.phone must be an E\.164 number/],
    ["a connection to someone not in the file", (raw) => { raw.connections[0].person_id = "b0000000-0000-4000-8000-000000000009" }, /connections\[0\]\.person_id must be one of people/],
    ["a handle for someone not in the file", (raw) => { raw.handles[1].person_id = "b0000000-0000-4000-8000-000000000009" }, /handles\[1\]\.person_id must be one of people/],
    ["a connection of another user", (raw) => { raw.connections[0].user_id = "b0000000-0000-4000-8000-000000000001" }, /connections\[0\]\.user_id must be users\[0\]\.id/],
    ["an unknown source", (raw) => { raw.connections[0].sources = ["myspace"] }, /connections\[0\]\.sources has an unknown source: myspace/],
    ["no sources", (raw) => { raw.connections[1].sources = [] }, /connections\[1\]\.sources must not be empty/],
    ["a negative count", (raw) => { raw.connections[0].dm_count = -1 }, /connections\[0\]\.dm_count must be a whole number/],
    ["a fractional count", (raw) => { raw.connections[0].dm_count = 1.5 }, /connections\[0\]\.dm_count must be a whole number/],
    ["a date that doesn't parse", (raw) => { raw.connections[0].last_dm_at = "last week" }, /connections\[0\]\.last_dm_at must be a date/],
    ["a follow flag that isn't a boolean", (raw) => { raw.connections[0].i_follow = "yes" }, /connections\[0\]\.i_follow must be true or false/],
    ["topics that aren't a list", (raw) => { raw.connections[0].topics = "hockey" }, /connections\[0\]\.topics must be an array/],
    ["a topic that isn't text", (raw) => { raw.connections[0].topics = ["hockey", 3] }, /connections\[0\]\.topics\[1\] must be text of 1 to 40 characters/],
    ["a blank topic", (raw) => { raw.connections[0].topics = [" "] }, /connections\[0\]\.topics\[0\] must be text of 1 to 40 characters/],
    ["a topic over 40 characters", (raw) => { raw.connections[0].topics = ["x".repeat(41)] }, /connections\[0\]\.topics\[0\] must be text of 1 to 40 characters/],
    ["more than 6 topics", (raw) => { raw.connections[0].topics = ["a", "b", "c", "d", "e", "f", "g"] }, /connections\[0\]\.topics must hold at most 6/],
    ["a label that isn't text", (raw) => { raw.connections[0].label = 7 }, /connections\[0\]\.label must be text or null/],
    ["a label over 30 characters", (raw) => { raw.connections[0].label = "x".repeat(31) }, /connections\[0\]\.label must be at most 30 characters/],
    ["emails that aren't a list", (raw) => { raw.connections[0].emails = "a@x.co" }, /connections\[0\]\.emails must be an array/],
    ["an email that isn't an address", (raw) => { raw.connections[0].emails = ["rae at example"] }, /connections\[0\]\.emails\[0\] must be an email address/],
    ["more than 10 emails", (raw) => { raw.connections[0].emails = Array.from({ length: 11 }, (_, i) => `n${i}@x.co`) }, /connections\[0\]\.emails must hold at most 10/],
    ["a separate follows list", (raw) => { raw.follows = [{ follower_id: USER, followed_id: USER }] }, /follows must be empty/],
  ]
  for (const [name, change, error] of rejects) {
    it(`rejects ${name}, naming the field`, () => {
      assert.throws(() => parseImport(mutate(change)), error)
    })
  }

  it("rejects input that isn't an object at all", () => {
    assert.throws(() => parseImport(null), /file must be an object/)
    assert.throws(() => parseImport([]), /file must be an object/)
  })
})
