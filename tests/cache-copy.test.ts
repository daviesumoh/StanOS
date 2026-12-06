// Copying the server's cache.json into Postgres (cacheCopy in lib/cache-store.ts), as
// migrate-disk does: live entries only, with ids the migration changed rewritten. No database.
import assert from "node:assert/strict"
import { describe, test } from "node:test"
import { cacheCopy } from "@/lib/cache-store"

const NOW = Date.parse("2026-12-06T12:00:00.000Z")
const OLD_USER = "aaaaaaaa-0000-4000-8000-000000000001", NEW_USER = "bbbbbbbb-0000-4000-8000-000000000001"
const OLD_PERSON = "aaaaaaaa-0000-4000-8000-000000000002", NEW_PERSON = "bbbbbbbb-0000-4000-8000-000000000002"
const KEPT = "cccccccc-0000-4000-8000-000000000003"
const idMap = { [OLD_USER]: NEW_USER, [OLD_PERSON]: NEW_PERSON }

describe("cacheCopy", () => {
  test("live entries become sets with their expiry; expired and cleared ones are left out", () => {
    const copy = cacheCopy({
      "optin\u0000+14165550101": { v: true, exp: null },
      "event\u0000https://lu.ma/x": { v: { title: "x" }, exp: NOW + 60_000 },
      "event\u0000https://lu.ma/old": { v: { title: "old" }, exp: NOW - 1 },
      "pw-ask\u0000u": { v: null, exp: NOW + 60_000 },
    }, {}, NOW)
    assert.deepEqual(copy.ops, [
      ["set", "optin", "+14165550101", true, null],
      ["set", "event", "https://lu.ma/x", { title: "x" }, "2026-12-06T12:01:00.000Z"],
    ])
    assert.deepEqual(copy.skipped, { expired: 1, cleared: 1, malformed: 0 })
  })

  test("an id the migration changed is rewritten in the key and anywhere in the value; other ids stay", () => {
    const copy = cacheCopy({
      [`feedback-notes\u0000${OLD_USER}`]: { v: ["shorter"], exp: null },
      [`via\u0000intro-1`]: { v: { friend: OLD_PERSON, others: [KEPT, OLD_PERSON.toUpperCase()] }, exp: null },
      [`card\u0000${KEPT}`]: { v: { owner: KEPT }, exp: null },
    }, idMap, NOW)
    assert.deepEqual(copy.ops, [
      ["set", "feedback-notes", NEW_USER, ["shorter"], null],
      ["set", "via", "intro-1", { friend: NEW_PERSON, others: [KEPT, NEW_PERSON] }, null],
      ["set", "card", KEPT, { owner: KEPT }, null],
    ])
    assert.equal(copy.rewritten, 2)
  })

  test("entries not shaped as the cache saves them are counted, not copied", () => {
    const copy = cacheCopy({
      "no-separator": { v: 1, exp: null },
      "ok\u0000k": { v: 1, exp: "soon" },
      "ok\u0000j": "just a string",
      "ok\u0000fine": { v: 1, exp: null },
    }, {}, NOW)
    assert.deepEqual(copy.ops, [["set", "ok", "fine", 1, null]])
    assert.equal(copy.skipped.malformed, 3)
  })

  test("a file that isn't an object of entries copies nothing", () => {
    for (const bad of [null, [], "text", 3]) assert.throws(() => cacheCopy(bad, {}, NOW), /cache\.json is not an object/)
    assert.deepEqual(cacheCopy({}, {}, NOW), { ops: [], skipped: { expired: 0, cleared: 0, malformed: 0 }, rewritten: 0 })
  })
})
